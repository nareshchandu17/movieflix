import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { createWriteStream } from "fs";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import Download, {
  ACTIVE_DOWNLOAD_STATUSES,
  DownloadStatus,
} from "@/features/downloads/models/Download";
import DownloadPreference from "@/features/downloads/models/DownloadPreference";
import {
  DEFAULT_USER_QUOTA_BYTES,
  DOWNLOAD_CHUNK_SIZE,
  DOWNLOAD_RATE_LIMIT_BPS,
  MAX_CONCURRENT_DOWNLOADS,
  MAX_RETRY_ATTEMPTS,
  PROGRESS_PERSIST_INTERVAL_MS,
  RETRY_BASE_DELAY_MS,
  RETRY_MAX_DELAY_MS,
} from "./config";
import {
  finalRelPath,
  removeTempFile,
  resolveStoragePath,
  tempRelPath,
  userDir,
  userStorageBytes,
} from "./storage";
import {
  resolveDownloadSource,
  SourceUnavailableError,
  ResolvedSource,
} from "./sourceResolver";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CreateDownloadInput {
  contentType: "movie" | "series" | "episode";
  contentId: string;
  title: string;
  subtitle?: string;
  posterUrl?: string;
  year?: number;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  quality?: string;
  autoQueued?: boolean;
}

interface JobRuntime {
  docId: string;
  userId: string;
  abort: AbortController;
  pauseRequested: boolean;
  cancelRequested: boolean;
  activeReadStream: fs.ReadStream | null;
  activeReader: ReadableStreamDefaultReader<Uint8Array> | null;
  activeDest: fs.WriteStream | null;
  /** Absolute downloaded position (resume offset + bytes written this run) */
  bytesDownloaded: number;
  speedSamples: Array<{ t: number; bytes: number }>;
  lastPersistAt: number;
  persistTimer: NodeJS.Timeout | null;
}

interface GlobalEngine {
  jobs: Map<string, JobRuntime>;
  recovered: boolean;
  scheduling: boolean;
  retryTimer: NodeJS.Timeout | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __movieflixDownloadEngine: GlobalEngine | undefined;
}

function engine(): GlobalEngine {
  if (!globalThis.__movieflixDownloadEngine) {
    globalThis.__movieflixDownloadEngine = {
      jobs: new Map(),
      recovered: false,
      scheduling: false,
      retryTimer: null,
    };
  }
  return globalThis.__movieflixDownloadEngine;
}

function newJob(docId: string, userId: string): JobRuntime {
  return {
    docId,
    userId,
    abort: new AbortController(),
    pauseRequested: false,
    cancelRequested: false,
    activeReadStream: null,
    activeReader: null,
    activeDest: null,
    bytesDownloaded: 0,
    speedSamples: [],
    lastPersistAt: 0,
    persistTimer: null,
  };
}

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

const ALLOWED_TRANSITIONS: Record<DownloadStatus, DownloadStatus[]> = {
  CREATED: ["QUEUED", "CANCELLED", "SOURCE_UNAVAILABLE"],
  QUEUED: ["RESOLVING_SOURCE", "PAUSED", "CANCELLED"],
  RESOLVING_SOURCE: ["DOWNLOADING", "PAUSED", "CANCELLED", "FAILED", "SOURCE_UNAVAILABLE"],
  DOWNLOADING: ["PAUSING", "PAUSED", "VERIFYING", "CANCELLED", "FAILED"],
  PAUSING: ["PAUSED", "CANCELLED", "FAILED"],
  PAUSED: ["RESUMING", "QUEUED", "CANCELLED", "FAILED"],
  RESUMING: ["DOWNLOADING", "PAUSED", "CANCELLED", "FAILED"],
  VERIFYING: ["COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["QUEUED", "CANCELLED"],
  CANCELLED: [],
  SOURCE_UNAVAILABLE: ["QUEUED", "CANCELLED"],
};

export function canTransition(from: DownloadStatus, to: DownloadStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

async function transition(
  docId: string,
  to: DownloadStatus,
  extra: Record<string, unknown> = {}
): Promise<void> {
  const doc = await Download.findById(docId).lean();
  if (!doc) return;
  const from = doc.status as DownloadStatus;
  if (from === to) {
    if (Object.keys(extra).length) {
      await Download.updateOne({ _id: docId }, { $set: extra });
    }
    return;
  }
  if (!canTransition(from, to)) {
    console.warn(`[downloads] Illegal transition ${from} -> ${to} for ${docId}`);
    return;
  }
  await Download.updateOne({ _id: docId }, { $set: { status: to, ...extra } });
}

// ---------------------------------------------------------------------------
// Progress math
// ---------------------------------------------------------------------------

export function computeProgress(downloaded: number, expected: number | null): number {
  if (!expected || expected <= 0) return 0;
  return Math.min(100, (downloaded / expected) * 100);
}

function computeSpeedEta(
  samples: Array<{ t: number; bytes: number }>,
  downloaded: number,
  expected: number | null
): { speedBps: number; etaSeconds: number | null } {
  const now = Date.now();
  const window = samples.filter((s) => now - s.t <= 5000);
  if (window.length < 2) return { speedBps: 0, etaSeconds: null };
  const first = window[0];
  const last = window[window.length - 1];
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0) return { speedBps: 0, etaSeconds: null };
  const speedBps = Math.max(0, (last.bytes - first.bytes) / dt);
  const remaining = expected != null ? Math.max(0, expected - downloaded) : null;
  const etaSeconds =
    speedBps > 0 && remaining != null ? Math.round(remaining / speedBps) : null;
  return { speedBps, etaSeconds };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function backoffDelay(attempt: number): number {
  const exp = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** attempt);
  const jitter = Math.floor(Math.random() * exp * 0.3);
  return exp + jitter;
}

// ---------------------------------------------------------------------------
// Progress persistence (throttled writes to Mongo)
// ---------------------------------------------------------------------------

async function persistProgress(job: JobRuntime, force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - job.lastPersistAt < PROGRESS_PERSIST_INTERVAL_MS) return;
  job.lastPersistAt = now;

  const doc = await Download.findById(job.docId).lean();
  if (!doc) return;

  const { speedBps, etaSeconds } = computeSpeedEta(
    job.speedSamples,
    job.bytesDownloaded,
    doc.expectedBytes ?? null
  );

  await Download.updateOne(
    { _id: job.docId },
    {
      $set: {
        downloadedBytes: job.bytesDownloaded,
        progress: computeProgress(job.bytesDownloaded, doc.expectedBytes ?? null),
        speedBps: Math.round(speedBps),
        etaSeconds,
      },
    }
  );
}

function startPersistTimer(job: JobRuntime): void {
  if (job.persistTimer) return;
  job.persistTimer = setInterval(() => {
    persistProgress(job).catch(() => {});
  }, PROGRESS_PERSIST_INTERVAL_MS);
}

function stopPersistTimer(job: JobRuntime): void {
  if (job.persistTimer) {
    clearInterval(job.persistTimer);
    job.persistTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Byte pumping
// ---------------------------------------------------------------------------

async function throttle(bytesWritten: number, rl: { t0: number; bytes: number }) {
  if (DOWNLOAD_RATE_LIMIT_BPS <= 0) return;
  rl.bytes += bytesWritten;
  const elapsed = (Date.now() - rl.t0) / 1000;
  const expected = rl.bytes / DOWNLOAD_RATE_LIMIT_BPS;
  const wait = expected - elapsed;
  if (wait > 0) await sleep(wait * 1000);
}

function recordChunk(job: JobRuntime, n: number) {
  job.bytesDownloaded += n;
  job.speedSamples.push({ t: Date.now(), bytes: job.bytesDownloaded });
  // Bound the sample array
  if (job.speedSamples.length > 2000) {
    job.speedSamples = job.speedSamples.slice(-1000);
  }
}

async function pumpLocalFile(
  job: JobRuntime,
  source: ResolvedSource,
  offset: number,
  dest: fs.WriteStream
): Promise<void> {
  const rs = fs.createReadStream(source.localPath!, {
    start: offset,
    highWaterMark: DOWNLOAD_CHUNK_SIZE,
  });
  job.activeReadStream = rs;
  const rl = { t0: Date.now(), bytes: 0 };

  try {
    for await (const chunk of rs) {
      if (job.pauseRequested || job.cancelRequested) {
        rs.destroy();
        break;
      }
      const buf = chunk as Buffer;
      const canContinue = dest.write(buf);
      recordChunk(job, buf.length);
      // Wait for drain BEFORE throttling: the throttle sleep gives the stream
      // time to emit 'drain', after which waiting for another one deadlocks.
      if (!canContinue) {
        await waitDrainOrClose(dest);
      }
      await throttle(buf.length, rl);
    }
  } finally {
    job.activeReadStream = null;
    if (!rs.destroyed) rs.destroy();
  }
}

/**
 * Generated source: writes a real file of `totalBytes` where every byte comes
 * from cyclically repeating the prefix asset. The file starts with a complete,
 * playable MP4 (moov atom up front) and is byte-identical on every run for a
 * given contentKey+quality, so resume/verify are deterministic.
 */
async function pumpGenerated(
  job: JobRuntime,
  source: ResolvedSource,
  offset: number,
  dest: fs.WriteStream
): Promise<void> {
  const spec = source.generated;
  if (!spec) throw new Error("Generated source missing spec");
  const prefix = await fsp.readFile(spec.prefixPath);
  const plen = prefix.length;
  const total = spec.totalBytes;
  const rl = { t0: Date.now(), bytes: 0 };

  let pos = offset;
  while (pos < total) {
    if (job.pauseRequested || job.cancelRequested) break;
    // Never wrap mid-chunk so prefix.copy stays contiguous
    const chunkLen = Math.min(
      DOWNLOAD_CHUNK_SIZE,
      total - pos,
      plen - (pos % plen)
    );
    const buf = Buffer.allocUnsafe(chunkLen);
    const startIdx = pos % plen;
    prefix.copy(buf, 0, startIdx, startIdx + chunkLen);

    const canContinue = dest.write(buf);
    recordChunk(job, chunkLen);
    if (!canContinue) {
      await waitDrainOrClose(dest);
    }
    await throttle(chunkLen, rl);
    pos += chunkLen;
  }
}

/** Wait for drain, but also resolve if the stream is closed/destroyed. */
function waitDrainOrClose(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      stream.off("drain", done);
      stream.off("close", done);
      stream.off("error", done);
      resolve();
    };
    stream.once("drain", done);
    stream.once("close", done);
    stream.once("error", done);
  });
}

interface RemoteOpenResult {
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  restartFromZero: boolean;
}

async function openRemoteStream(
  job: JobRuntime,
  source: ResolvedSource,
  offset: number
): Promise<RemoteOpenResult> {
  const headers: Record<string, string> = {
    "User-Agent": "MovieFlix-DownloadEngine/1.0",
  };
  if (offset > 0) headers["Range"] = `bytes=${offset}-`;

  const res = await fetch(source.url, {
    headers,
    signal: job.abort.signal,
    redirect: "follow",
  });

  if (!res.ok && res.status !== 206) {
    throw new Error(`Source HTTP ${res.status}`);
  }
  if (!res.body) throw new Error("Source returned empty body");

  if (offset > 0 && res.status !== 206) {
    // Server ignored Range — signal caller to restart from zero
    await res.body.cancel().catch(() => {});
    return { reader: null, restartFromZero: true };
  }

  if (offset > 0 && res.status === 206) {
    const cr = res.headers.get("content-range") || "";
    const m = cr.match(/bytes\s+(\d+)-/);
    const start = m ? parseInt(m[1], 10) : NaN;
    if (!isNaN(start) && start !== offset) {
      throw new Error(`Content-Range mismatch: expected ${offset}, got ${start}`);
    }
  }

  const reader = res.body.getReader();
  job.activeReader = reader;
  return { reader, restartFromZero: false };
}

async function pumpRemoteReader(
  job: JobRuntime,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  dest: fs.WriteStream
): Promise<void> {
  const rl = { t0: Date.now(), bytes: 0 };
  try {
    while (true) {
      if (job.pauseRequested || job.cancelRequested) break;
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;

      const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      const canContinue = dest.write(buf);
      recordChunk(job, buf.length);
      if (!canContinue) {
        await waitDrainOrClose(dest);
      }
      await throttle(buf.length, rl);
      if (job.pauseRequested || job.cancelRequested) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {}
    job.activeReader = null;
  }
}

function endStream(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once("finish", resolve);
    stream.once("error", reject);
    stream.end();
  });
}

// ---------------------------------------------------------------------------
// Core transfer for one job
// ---------------------------------------------------------------------------

async function runTransfer(job: JobRuntime, source: ResolvedSource): Promise<void> {
  const docId = job.docId;
  const userId = job.userId;

  const tempRel = tempRelPath(userId, docId);
  const finalRel = finalRelPath(userId, docId, source.fileName);
  const absTemp = (await resolveStoragePath(tempRel))!;
  const absFinal = (await resolveStoragePath(finalRel))!;
  await userDir(userId);

  const doc = await Download.findById(docId);
  if (!doc) return;
  let offset = doc.downloadedBytes || 0;
  job.bytesDownloaded = offset;

  // If we already have all expected bytes persisted, just verify & commit
  if (source.expectedBytes != null && offset >= source.expectedBytes && offset > 0) {
    // Final file may already exist (e.g. completion was recorded, then the job
    // was retried) — verify it directly before touching the temp file.
    try {
      const finalStat = await fsp.stat(absFinal);
      if (finalStat.size >= source.expectedBytes) {
        await finalizeCompletion(job, source, absTemp, absFinal, finalRel);
        return;
      }
    } catch {
      // final missing — continue to temp check
    }
    try {
      const stat = await fsp.stat(absTemp);
      if (stat.size >= source.expectedBytes) {
        await finalizeCompletion(job, source, absTemp, absFinal, finalRel);
        return;
      }
    } catch {
      // temp missing — fall through and re-download
      offset = 0;
      await Download.updateOne({ _id: docId }, { $set: { downloadedBytes: 0 } });
    }
  }

  // Reconcile temp file size with persisted offset
  try {
    const stat = await fsp.stat(absTemp);
    if (stat.size !== offset) {
      if (stat.size < offset) {
        offset = stat.size;
      } else {
        await fsp.truncate(absTemp, offset);
      }
      job.bytesDownloaded = offset;
      await Download.updateOne({ _id: docId }, { $set: { downloadedBytes: offset } });
    }
  } catch {
    offset = 0;
    job.bytesDownloaded = 0;
    await Download.updateOne({ _id: docId }, { $set: { downloadedBytes: 0 } });
  }

  const dest = createWriteStream(absTemp, { flags: offset > 0 ? "a" : "w" });
  job.activeDest = dest;

  try {
    if (source.sourceType === "generated") {
      await pumpGenerated(job, source, offset, dest);
    } else if (source.sourceType === "local") {
      await pumpLocalFile(job, source, offset, dest);
    } else {
      let currentOffset = offset;
      for (let attempt = 0; attempt < 2; attempt++) {
        const { reader, restartFromZero } = await openRemoteStream(job, source, currentOffset);
        if (restartFromZero) {
          // Server ignored Range — restart cleanly from byte 0
          dest.destroy();
          await fsp.writeFile(absTemp, "");
          currentOffset = 0;
          job.bytesDownloaded = 0;
          await Download.updateOne({ _id: docId }, { $set: { downloadedBytes: 0 } });
          const dest2 = createWriteStream(absTemp, { flags: "w" });
          job.activeDest = dest2;
          const open2 = await openRemoteStream(job, source, 0);
          if (!open2.reader) throw new Error("Source returned no body");
          await pumpRemoteReader(job, open2.reader, dest2);
          await endStream(dest2);
          job.activeDest = null;
          break;
        }
        if (!reader) throw new Error("Source returned no body");
        await pumpRemoteReader(job, reader, dest);
        await endStream(dest);
        job.activeDest = null;
        break;
      }
    }
  } catch (err) {
    job.activeDest?.destroy();
    job.activeDest = null;
    if (job.pauseRequested) {
      await endStreamSafe(dest);
      await transition(docId, "PAUSED", { pausedAt: new Date() });
      return;
    }
    if (job.cancelRequested) {
      await removeTempFile(tempRel);
      await transition(docId, "CANCELLED");
      return;
    }
    throw err;
  }

  if (job.pauseRequested) {
    await endStreamSafe(dest);
    await transition(docId, "PAUSED", { pausedAt: new Date() });
    return;
  }
  if (job.cancelRequested) {
    dest.destroy();
    await removeTempFile(tempRel);
    await transition(docId, "CANCELLED");
    return;
  }

  // Local path may still have an open dest — ensure closed
  if (job.activeDest === dest) {
    try {
      await endStream(dest);
    } catch {}
    job.activeDest = null;
  }

  await transition(docId, "VERIFYING");

  const stat = await fsp.stat(absTemp).catch(() => null);
  const actualBytes = stat?.size ?? 0;

  // Persist final byte count before integrity check
  await Download.updateOne(
    { _id: docId },
    { $set: { downloadedBytes: actualBytes } }
  );

  const expected = source.expectedBytes;
  if (expected != null && expected > 0 && actualBytes !== expected) {
    if (actualBytes < expected) {
      await handleFailure(
        job,
        new Error(`Incomplete download: ${actualBytes}/${expected} bytes`)
      );
      return;
    }
  }

  // Quota enforcement at commit time
  const used = await userStorageBytes(userId);
  if (used + actualBytes > DEFAULT_USER_QUOTA_BYTES) {
    await handleFailure(
      job,
      new Error(`Storage quota exceeded (${DEFAULT_USER_QUOTA_BYTES} bytes per user)`)
    );
    return;
  }

  // Commit: rename .part -> final
  try {
    await fsp.mkdir(path.dirname(absFinal), { recursive: true });
    await fsp.rename(absTemp, absFinal);
  } catch {
    await fsp.copyFile(absTemp, absFinal);
    await fsp.unlink(absTemp).catch(() => {});
  }

  await Download.updateOne(
    { _id: docId },
    {
      $set: {
        status: "COMPLETED",
        downloadedBytes: actualBytes,
        expectedBytes: expected ?? actualBytes,
        progress: 100,
        speedBps: 0,
        etaSeconds: null,
        storagePath: finalRel,
        tempPath: "",
        completedAt: new Date(),
        errorCode: "",
        errorMessage: "",
      },
    }
  );

  scheduleQueue().catch(() => {});
}

async function endStreamSafe(stream: fs.WriteStream): Promise<void> {
  try {
    if (!stream.destroyed) await endStream(stream);
  } catch {}
}

async function finalizeCompletion(
  job: JobRuntime,
  source: ResolvedSource,
  absTemp: string,
  absFinal: string,
  finalRel: string
): Promise<void> {
  try {
    await fsp.mkdir(path.dirname(absFinal), { recursive: true });
    await fsp.rename(absTemp, absFinal);
  } catch {
    try {
      await fsp.access(absFinal);
    } catch {
      throw new Error("Completed file missing from storage");
    }
  }
  const stat = await fsp.stat(absFinal);
  await Download.updateOne(
    { _id: job.docId },
    {
      $set: {
        status: "COMPLETED",
        downloadedBytes: stat.size,
        expectedBytes: stat.size,
        progress: 100,
        speedBps: 0,
        etaSeconds: null,
        storagePath: finalRel,
        tempPath: "",
        completedAt: new Date(),
      },
    }
  );
  scheduleQueue().catch(() => {});
}

async function handleFailure(job: JobRuntime, err: Error): Promise<void> {
  const docId = job.docId;
  console.error('[downloads] transfer failed for ' + docId + ':', err?.message || err);
  const doc = await Download.findById(docId);
  if (!doc) return;

  const retryCount = (doc.retryCount || 0) + 1;
  const message = err.message || "Download failed";
  const maxRetries = doc.maxRetries || MAX_RETRY_ATTEMPTS;

  if (retryCount <= maxRetries) {
    // Auto-retry with exponential backoff + jitter via the queue
    await Download.updateOne(
      { _id: docId },
      {
        $set: {
          status: "QUEUED",
          retryCount,
          nextRetryAt: new Date(Date.now() + backoffDelay(retryCount - 1)),
          errorCode: classifyError(err),
          errorMessage: message.slice(0, 500),
          speedBps: 0,
          etaSeconds: null,
        },
      }
    );
    scheduleQueue().catch(() => {});
    return;
  }

  await Download.updateOne(
    { _id: docId },
    {
      $set: {
        status: "FAILED",
        retryCount,
        errorCode: classifyError(err),
        errorMessage: message.slice(0, 500),
        speedBps: 0,
        etaSeconds: null,
      },
    }
  );
  scheduleQueue().catch(() => {});
}

function classifyError(err: Error): string {
  const msg = err.message || "";
  if (/HTTP 403/.test(msg)) return "HTTP_403";
  if (/HTTP 404/.test(msg)) return "HTTP_404";
  if (/HTTP 41[0-9]/.test(msg)) return "HTTP_RANGE";
  if (/HTTP 5\d\d/.test(msg)) return "HTTP_5XX";
  if (/abort|AbortError/i.test(msg)) return "ABORTED";
  if (/ENOSPC|quota|STORAGE_FULL/i.test(msg)) return "STORAGE_FULL";
  if (/timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|network|fetch failed/i.test(msg))
    return "NETWORK";
  if (/Content-Range|Incomplete/i.test(msg)) return "INCOMPLETE";
  return "UNKNOWN";
}

// ---------------------------------------------------------------------------
// Launch / scheduler
// ---------------------------------------------------------------------------

async function launchJob(job: JobRuntime): Promise<void> {
  const docId = job.docId;
  try {
    await transition(docId, "RESOLVING_SOURCE");

    const doc = await Download.findById(docId);
    if (!doc) return;

    const source = await resolveDownloadSource({
      contentType: doc.contentType as "movie" | "series" | "episode",
      contentId: doc.contentId,
      contentKey: doc.contentKey,
      title: doc.title,
      seasonNumber: doc.seasonNumber ?? undefined,
      episodeNumber: doc.episodeNumber ?? undefined,
      episodeTitle: doc.episodeTitle ?? undefined,
      quality: doc.quality || "Auto",
    });

    await Download.updateOne(
      { _id: docId },
      {
        $set: {
          sourceType: source.sourceType,
          sourceUrl: source.url,
          localSourcePath: source.localPath || "",
          mimeType: source.mimeType,
          fileName: source.fileName,
          expectedBytes: source.expectedBytes,
          supportsRange: source.supportsRange,
          etag: source.etag || "",
          lastModified: source.lastModified ? new Date(source.lastModified) : null,
          tempPath: tempRelPath(job.userId, docId),
          downloadedBytes: doc.downloadedBytes || 0,
        },
      }
    );

    // Early quota check: if the known size can't fit, fail before writing GBs.
    // (Commit-time check in runTransfer remains as the backstop.)
    if (source.expectedBytes != null && source.expectedBytes > 0) {
      const used = await userStorageBytes(job.userId);
      const already = doc.downloadedBytes || 0;
      const remaining = source.expectedBytes - already;
      if (used + remaining > DEFAULT_USER_QUOTA_BYTES) {
        await transition(docId, "FAILED", {
          errorCode: "STORAGE_FULL",
          errorMessage: `Not enough storage: need ~${Math.ceil(remaining / 1073741824)}GB, quota is ${Math.floor(DEFAULT_USER_QUOTA_BYTES / 1073741824)}GB.`,
          speedBps: 0,
          etaSeconds: null,
        });
        return;
      }
    }

    await transition(docId, "DOWNLOADING", { startedAt: new Date() });
    startPersistTimer(job);

    await runTransfer(job, source);
  } catch (err: any) {
    if (err instanceof SourceUnavailableError) {
      await transition(docId, "SOURCE_UNAVAILABLE", {
        errorCode: "SOURCE_UNAVAILABLE",
        errorMessage: err.message.slice(0, 500),
      });
    } else if (job.cancelRequested) {
      await transition(docId, "CANCELLED");
    } else if (job.pauseRequested) {
      await transition(docId, "PAUSED", { pausedAt: new Date() });
    } else {
      await handleFailure(job, err);
    }
  } finally {
    stopPersistTimer(job);
    engine().jobs.delete(docId);
    await persistProgress(job, true).catch(() => {});
    scheduleQueue().catch(() => {});
  }
}

async function countRunningJobs(): Promise<number> {
  const e = engine();
  let running = 0;
  for (const [docId] of e.jobs) {
    const doc = await Download.findById(docId).lean();
    if (
      doc &&
      ["RESOLVING_SOURCE", "DOWNLOADING", "RESUMING", "VERIFYING"].includes(doc.status)
    ) {
      running++;
    }
  }
  return running;
}

export async function scheduleQueue(): Promise<void> {
  const e = engine();
  if (e.scheduling) return;
  e.scheduling = true;
  try {
    for (;;) {
      const running = await countRunningJobs();
      const slots = MAX_CONCURRENT_DOWNLOADS - running;
      if (slots <= 0) break;

      const next = await Download.findOne({
        status: "QUEUED",
        $or: [
          { nextRetryAt: null },
          { nextRetryAt: { $exists: false } },
          { nextRetryAt: { $lte: new Date() } },
        ],
      })
        .sort({ createdAt: 1 })
        .lean();

      if (!next) break;

      // Atomically claim the job BEFORE launching — prevents the same QUEUED
      // doc from being picked up twice while launchJob's first await runs.
      const claimed = await Download.findOneAndUpdate(
        { _id: next._id, status: "QUEUED" },
        { $set: { status: "RESOLVING_SOURCE" } }
      );
      if (!claimed) continue; // another scheduler instance took it

      const job = newJob(next._id.toString(), next.userId.toString());
      e.jobs.set(job.docId, job);
      launchJob(job).catch((err) =>
        console.error("[downloads] launchJob crashed:", err)
      );
    }
  } finally {
    e.scheduling = false;
    armRetryTimer();
  }
}

/**
 * If QUEUED jobs are waiting on a future nextRetryAt, wake the scheduler when
 * the earliest one comes due. Without this, backoff retries would never run.
 */
async function armRetryTimer(): Promise<void> {
  const e = engine();
  if (e.retryTimer) {
    clearTimeout(e.retryTimer);
    e.retryTimer = null;
  }
  const pending = await Download.findOne({
    status: "QUEUED",
    nextRetryAt: { $gt: new Date() },
  })
    .sort({ nextRetryAt: 1 })
    .lean();
  if (!pending?.nextRetryAt) return;
  const delay = Math.max(500, new Date(pending.nextRetryAt).getTime() - Date.now());
  e.retryTimer = setTimeout(() => {
    e.retryTimer = null;
    scheduleQueue().catch(() => {});
  }, delay);
  e.retryTimer.unref?.();
}

// ---------------------------------------------------------------------------
// Recovery on process start / first use
// ---------------------------------------------------------------------------

export async function recoverInterruptedDownloads(): Promise<void> {
  const e = engine();
  if (e.recovered) return;
  e.recovered = true;

  await connectDB();

  const result = await Download.updateMany(
    {
      status: {
        $in: ["RESOLVING_SOURCE", "DOWNLOADING", "PAUSING", "RESUMING", "VERIFYING"],
      },
    },
    { $set: { status: "PAUSED", pausedAt: new Date() } }
  );
  await Download.updateMany({ status: "CREATED" }, { $set: { status: "QUEUED" } });

  if (result.modifiedCount > 0) {
    console.log(
      `[downloads] Recovered ${result.modifiedCount} interrupted download(s) to PAUSED`
    );
  }

  await scheduleQueue();
}

// ---------------------------------------------------------------------------
// Public API used by route handlers
// ---------------------------------------------------------------------------

export async function getUserPreferences(userId: string) {
  await connectDB();
  return DownloadPreference.findOne({ userId }).lean();
}

export async function upsertUserPreferences(
  userId: string,
  patch: Record<string, unknown>
) {
  await connectDB();
  const allowed = [
    "quality",
    "wifiOnly",
    "autoDeleteWatched",
    "smartDownloads",
    "smartCleanup",
    "travelModeAutoDetect",
    "downloadRecommendations",
    "mobileDataQualityCap",
    "maxConcurrent",
  ];
  const clean: Record<string, unknown> = {};
  for (const k of allowed) if (k in patch) clean[k] = patch[k];
  return DownloadPreference.findOneAndUpdate(
    { userId },
    { $set: clean },
    { returnDocument: "after", upsert: true }
  ).lean();
}

function buildContentKey(input: CreateDownloadInput): string {
  if (input.contentType === "episode") {
    return `episode:${input.contentId}:s${input.seasonNumber ?? 0}:e${input.episodeNumber ?? 0}`;
  }
  return `${input.contentType}:${input.contentId}`;
}

export async function createDownload(
  userId: string,
  input: CreateDownloadInput
): Promise<{ download: any; created: boolean }> {
  await connectDB();
  await recoverInterruptedDownloads();

  const contentKey = buildContentKey(input);

  // Dedupe: an active job for the same content returns the existing job
  const existing = await Download.findOne({
    userId,
    contentKey,
    status: { $in: ACTIVE_DOWNLOAD_STATUSES },
  }).lean();
  if (existing) return { download: existing, created: false };

  // Already completed → idempotent return
  const completed = await Download.findOne({
    userId,
    contentKey,
    status: "COMPLETED",
  })
    .sort({ completedAt: -1 })
    .lean();
  if (completed) return { download: completed, created: false };

  // Default quality from user preferences when the caller doesn't specify
  let quality = input.quality;
  if (!quality || quality === "Auto") {
    const pref = await getUserPreferences(userId);
    quality = pref?.quality || "Auto";
  }

  let doc;
  try {
    doc = await Download.create({
      userId,
      contentType: input.contentType,
      contentId: String(input.contentId),
      contentKey,
      title: input.title,
      subtitle: input.subtitle || "",
      posterUrl: input.posterUrl || "",
      year: input.year,
      seasonNumber: input.seasonNumber,
      episodeNumber: input.episodeNumber,
      episodeTitle: input.episodeTitle,
      quality,
      status: "QUEUED",
      fileName: `${contentKey}.mp4`,
      autoQueued: !!input.autoQueued,
      queuePosition: Date.now(),
    });
  } catch (err: any) {
    // Partial unique index race — fetch the winner
    if (err?.code === 11000) {
      const winner = await Download.findOne({
        userId,
        contentKey,
        status: { $in: ACTIVE_DOWNLOAD_STATUSES },
      }).lean();
      if (winner) return { download: winner, created: false };
    }
    throw err;
  }

  await scheduleQueue();
  return { download: doc.toObject(), created: true };
}

async function getOwnedJob(userId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) return null;
  return Download.findOne({ _id: id, userId }).lean();
}

export async function controlDownload(
  userId: string,
  id: string,
  action: "pause" | "resume" | "cancel" | "retry"
): Promise<{ ok: boolean; error?: string }> {
  await connectDB();
  await recoverInterruptedDownloads();

  const doc = await getOwnedJob(userId, id);
  if (!doc) return { ok: false, error: "Download not found" };

  const status = doc.status as DownloadStatus;
  const job = engine().jobs.get(id);

  switch (action) {
    case "pause": {
      if (status === "DOWNLOADING" || status === "RESUMING" || status === "RESOLVING_SOURCE" || status === "VERIFYING") {
        if (job) {
          job.pauseRequested = true;
          job.cancelRequested = false;
          job.abort.abort();
          job.activeReadStream?.destroy();
          try {
            await job.activeReader?.cancel();
          } catch {}
          job.activeDest?.destroy();
          await transition(id, "PAUSING");
        } else {
          await transition(id, "PAUSED", { pausedAt: new Date() });
        }
        return { ok: true };
      }
      if (status === "QUEUED") {
        await transition(id, "PAUSED", { pausedAt: new Date() });
        return { ok: true };
      }
      return { ok: false, error: `Cannot pause a ${status} download` };
    }

    case "resume": {
      if (status === "PAUSED" || status === "FAILED" || status === "SOURCE_UNAVAILABLE") {
        await Download.updateOne(
          { _id: id },
          {
            $set: {
              status: "QUEUED",
              nextRetryAt: null,
              errorCode: "",
              errorMessage: "",
            },
          }
        );
        await scheduleQueue();
        return { ok: true };
      }
      return { ok: false, error: `Cannot resume a ${status} download` };
    }

    case "cancel": {
      if (status === "COMPLETED" || status === "CANCELLED") {
        return { ok: false, error: `Cannot cancel a ${status} download` };
      }
      if (job) {
        job.cancelRequested = true;
        job.pauseRequested = false;
        job.abort.abort();
        job.activeReadStream?.destroy();
        try {
          await job.activeReader?.cancel();
        } catch {}
        job.activeDest?.destroy();
      } else {
        await removeTempFile(doc.tempPath || "");
        await Download.updateOne({ _id: id }, { $set: { status: "CANCELLED" } });
      }
      return { ok: true };
    }

    case "retry": {
      if (status !== "FAILED" && status !== "SOURCE_UNAVAILABLE") {
        return { ok: false, error: `Cannot retry a ${status} download` };
      }
      await Download.updateOne(
        { _id: id },
        {
          $set: {
            status: "QUEUED",
            retryCount: 0,
            nextRetryAt: null,
            errorCode: "",
            errorMessage: "",
          },
        }
      );
      await scheduleQueue();
      return { ok: true };
    }
  }
}

export async function deleteDownload(
  userId: string,
  id: string
): Promise<{ ok: boolean; error?: string }> {
  await connectDB();
  const doc = await getOwnedJob(userId, id);
  if (!doc) return { ok: false, error: "Download not found" };

  const status = doc.status as DownloadStatus;
  if (ACTIVE_DOWNLOAD_STATUSES.includes(status)) {
    await controlDownload(userId, id, "cancel");
    await sleep(300);
  }

  if (doc.tempPath) await removeTempFile(doc.tempPath);
  if (doc.storagePath) {
    const abs = await resolveStoragePath(doc.storagePath);
    if (abs) await fsp.unlink(abs).catch(() => {});
  }

  await Download.deleteOne({ _id: id, userId });
  return { ok: true };
}

/** Serialize a download doc for API responses (no absolute paths). */
export function serializeDownload(doc: any) {
  const expected = doc.expectedBytes ?? null;
  const downloaded = doc.downloadedBytes || 0;
  return {
    id: doc._id.toString(),
    contentType: doc.contentType,
    contentId: doc.contentId,
    contentKey: doc.contentKey,
    title: doc.title,
    subtitle: doc.subtitle || "",
    posterUrl: doc.posterUrl || "",
    year: doc.year ?? null,
    seasonNumber: doc.seasonNumber ?? null,
    episodeNumber: doc.episodeNumber ?? null,
    episodeTitle: doc.episodeTitle || "",
    quality: doc.quality || "Auto",
    status: doc.status,
    expectedBytes: expected,
    downloadedBytes: downloaded,
    progress:
      doc.status === "COMPLETED" ? 100 : computeProgress(downloaded, expected),
    speedBps: doc.speedBps || 0,
    etaSeconds: doc.etaSeconds ?? null,
    fileName: doc.fileName,
    mimeType: doc.mimeType || "video/mp4",
    fileUrl: doc.status === "COMPLETED" ? `/api/downloads/${doc._id}/file` : null,
    fileSizeBytes: doc.status === "COMPLETED" ? downloaded : null,
    supportsRange: !!doc.supportsRange,
    retryCount: doc.retryCount || 0,
    errorCode: doc.errorCode || "",
    errorMessage: doc.errorMessage || "",
    autoQueued: !!doc.autoQueued,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    startedAt: doc.startedAt ?? null,
    completedAt: doc.completedAt ?? null,
    pausedAt: doc.pausedAt ?? null,
  };
}

/** Aggregate stats for the downloads page. */
export async function getDownloadStats(userId: string) {
  await connectDB();
  const objectUserId = new mongoose.Types.ObjectId(userId);

  const [byStatus, storageAgg, breakdown] = await Promise.all([
    Download.aggregate([
      { $match: { userId: objectUserId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Download.aggregate([
      { $match: { userId: objectUserId, status: "COMPLETED" } },
      { $group: { _id: null, total: { $sum: "$downloadedBytes" } } },
    ]),
    Download.aggregate([
      { $match: { userId: objectUserId, status: "COMPLETED" } },
      { $group: { _id: "$contentType", total: { $sum: "$downloadedBytes" }, count: { $sum: 1 } } },
    ]),
  ]);

  const counts: Record<string, number> = {};
  for (const row of byStatus) counts[row._id] = row.count;

  const activeStatuses = [
    "RESOLVING_SOURCE",
    "DOWNLOADING",
    "PAUSING",
    "RESUMING",
    "VERIFYING",
  ];
  const downloading = activeStatuses.reduce((n, s) => n + (counts[s] || 0), 0);
  const queued =
    (counts["QUEUED"] || 0) + (counts["CREATED"] || 0) + (counts["PAUSED"] || 0);
  const completed = counts["COMPLETED"] || 0;
  const failed = (counts["FAILED"] || 0) + (counts["SOURCE_UNAVAILABLE"] || 0);

  return {
    downloading,
    queued,
    paused: counts["PAUSED"] || 0,
    completed,
    failed,
    cancelled: counts["CANCELLED"] || 0,
    storageUsedBytes: storageAgg[0]?.total || 0,
    totalItems: Object.values(counts).reduce((a, b) => a + b, 0),
    breakdown: breakdown.map((b: any) => ({
      contentType: b._id,
      bytes: b.total,
      count: b.count,
    })),
  };
}
