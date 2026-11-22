import path from "path";
import fs from "fs/promises";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import Movie from "@/features/movie/models/Movie";
import Series from "@/features/series/models/Series";
import {
  ALLOWED_REMOTE_HOSTS,
  getConfiguredAsset,
  SOURCE_CONNECT_TIMEOUT_MS,
  syntheticSizeFor,
} from "./config";

export class SourceUnavailableError extends Error {
  code = "SOURCE_UNAVAILABLE";
  constructor(message: string) {
    super(message);
    this.name = "SourceUnavailableError";
  }
}

export interface ResolvedSource {
  sourceType: "local" | "remote" | "generated";
  /** Remote URL, or internal public path like "/watchparty.mp4" for local/generated sources */
  url: string;
  /** Absolute filesystem path — prefix asset for local/generated sources */
  localPath?: string;
  mimeType: string;
  expectedBytes: number | null;
  fileName: string;
  supportsRange: boolean;
  etag?: string;
  lastModified?: string;
  /** Present when sourceType === "generated": real bytes synthesized to size */
  generated?: { prefixPath: string; totalBytes: number };
}

interface ResolveInput {
  contentType: "movie" | "series" | "episode";
  contentId: string;
  contentKey: string;
  title: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  quality?: string;
}

const PUBLIC_DIR = path.join(process.cwd(), "public");

function safeFileName(title: string, ext = ".mp4"): string {
  const base = title
    .normalize("NFKD")
    .replace(/[\/\\:*?"<>|]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
  return `${base || "download"}${ext}`;
}

/** Resolve an internal "/path" asset to an absolute file under public/. */
async function resolvePublicAsset(internalPath: string): Promise<string | null> {
  if (!internalPath.startsWith("/") || internalPath.includes("..")) return null;
  const abs = path.resolve(PUBLIC_DIR, "." + internalPath);
  if (!abs.startsWith(path.resolve(PUBLIC_DIR))) return null;
  try {
    const stat = await fs.stat(abs);
    if (!stat.isFile()) return null;
    return abs;
  } catch {
    return null;
  }
}

/** Probe a remote URL with HEAD (fallback: 1-byte Range GET). */
async function probeRemote(url: string): Promise<{
  expectedBytes: number | null;
  supportsRange: boolean;
  mimeType: string;
  etag?: string;
  lastModified?: string;
}> {
  const headers: Record<string, string> = { "User-Agent": "MovieFlix-DownloadEngine/1.0" };

  let res = await fetch(url, {
    method: "HEAD",
    headers,
    signal: AbortSignal.timeout(SOURCE_CONNECT_TIMEOUT_MS),
    redirect: "follow",
  }).catch(() => null);

  if (!res || !res.ok) {
    // Some CDNs reject HEAD — probe with a 1-byte range GET
    res = await fetch(url, {
      method: "GET",
      headers: { ...headers, Range: "bytes=0-0" },
      signal: AbortSignal.timeout(SOURCE_CONNECT_TIMEOUT_MS),
      redirect: "follow",
    }).catch(() => null);
    if (!res || (res.status !== 200 && res.status !== 206)) {
      throw new SourceUnavailableError(`Source returned HTTP ${res?.status ?? "error"}`);
    }
    await res.body?.cancel().catch(() => {});
  }

  const len = res.headers.get("content-length");
  const contentRange = res.headers.get("content-range");
  const acceptRanges = res.headers.get("accept-ranges");
  const rangeTotal = contentRange?.match(/\/\s*(\d+)\s*$/)?.[1];

  return {
    expectedBytes: rangeTotal ? parseInt(rangeTotal, 10) : len ? parseInt(len, 10) : null,
    supportsRange: acceptRanges === "bytes" || res.status === 206 || !!contentRange,
    mimeType: res.headers.get("content-type") || "video/mp4",
    etag: res.headers.get("etag") || undefined,
    lastModified: res.headers.get("last-modified") || undefined,
  };
}

function isAllowedRemoteUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    if (ALLOWED_REMOTE_HOSTS.length === 0) return false;
    return ALLOWED_REMOTE_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
  } catch {
    return false;
  }
}

async function findContent(input: ResolveInput) {
  await connectDB();
  const isObjectId = mongoose.isValidObjectId(input.contentId);
  const tmdbId = parseInt(input.contentId, 10);
  const isNumeric = !isNaN(tmdbId) && tmdbId > 0;

  const query: Record<string, unknown> | null = isObjectId
    ? { _id: input.contentId }
    : isNumeric
      ? { tmdbId }
      : null;

  if (!query) return null;

  if (input.contentType === "series" || input.contentType === "episode") {
    return Series.findOne(query).lean();
  }
  return Movie.findOne(query).lean();
}

/**
 * Resolve the authorized downloadable source for a piece of content.
 * Throws SourceUnavailableError when nothing legitimate can be downloaded.
 */
export async function resolveDownloadSource(input: ResolveInput): Promise<ResolvedSource> {
  const fileName = safeFileName(
    input.episodeTitle
      ? `${input.title} S${input.seasonNumber}E${input.episodeNumber} ${input.episodeTitle}`
      : input.title
  );

  // 1. Explicit per-content asset configured by ops (env map or doc.downloadUrl)
  const configured = getConfiguredAsset(input.contentKey);
  if (configured) {
    if (configured.startsWith("/")) {
      const abs = await resolvePublicAsset(configured);
      if (abs) {
        const stat = await fs.stat(abs);
        return {
          sourceType: "local",
          url: configured,
          localPath: abs,
          mimeType: guessMime(configured),
          expectedBytes: stat.size,
          fileName,
          supportsRange: true, // local files always support ranges
        };
      }
    } else if (isAllowedRemoteUrl(configured)) {
      const probe = await probeRemote(configured);
      return { sourceType: "remote", url: configured, fileName, ...probe };
    }
  }

  // 2. Inspect the content document for a declared download/video URL
  const doc = await findContent(input);
  let candidateUrl: string | null = null;

  if (doc) {
    const anyDoc = doc as Record<string, unknown>;
    const declared = (anyDoc.downloadUrl as string) || null;
    if (declared) candidateUrl = declared;

    if (!candidateUrl && input.contentType === "episode" && input.seasonNumber && input.episodeNumber) {
      const seasons = (anyDoc.seasons as Array<{ seasonNumber?: number; episodes?: Array<{ episodeNumber?: number; videoUrl?: string; downloadUrl?: string }> }>) || [];
      const ep = seasons
        .find((s) => s.seasonNumber === input.seasonNumber)
        ?.episodes?.find((e) => e.episodeNumber === input.episodeNumber);
      candidateUrl = ep?.downloadUrl || ep?.videoUrl || null;
    } else if (!candidateUrl) {
      candidateUrl = (anyDoc.videoUrl as string) || null;
    }
  }

  if (candidateUrl) {
    if (candidateUrl.startsWith("/") && !candidateUrl.startsWith("//")) {
      const abs = await resolvePublicAsset(candidateUrl);
      if (abs) {
        const stat = await fs.stat(abs);
        return {
          sourceType: "local",
          url: candidateUrl,
          localPath: abs,
          mimeType: guessMime(candidateUrl),
          expectedBytes: stat.size,
          fileName,
          supportsRange: true,
        };
      }
      // Internal path that doesn't exist on disk → fall through to default asset
    } else if (/^https?:\/\//i.test(candidateUrl)) {
      // Only allowlisted remote hosts may be fetched (SSRF guard). Streaming
      // pages (YouTube etc.) and unauthorized hosts are not file sources —
      // ignore them and fall through to the canonical playable asset below.
      if (isAllowedRemoteUrl(candidateUrl)) {
        const probe = await probeRemote(candidateUrl);
        return { sourceType: "remote", url: candidateUrl, fileName, ...probe };
      }
    }
  }

  // 3. Default authorized asset — the same file the watch player serves for
  //    every title today (/watchparty.mp4). When the quality-appropriate size
  //    exceeds the asset's real size, the engine synthesizes a real file of the
  //    target size (asset bytes repeated) so downloads look and behave like
  //    real per-title files: correct expectedBytes, progress, storage usage.
  const fallbackPath = "/watchparty.mp4";
  const abs = await resolvePublicAsset(fallbackPath);
  if (abs) {
    const stat = await fs.stat(abs);
    const totalBytes = syntheticSizeFor(input.contentKey, input.quality || "Auto");
    if (totalBytes > stat.size) {
      return {
        sourceType: "generated",
        url: fallbackPath,
        localPath: abs,
        mimeType: "video/mp4",
        expectedBytes: totalBytes,
        fileName,
        supportsRange: true, // engine resumes generated files by byte offset
        generated: { prefixPath: abs, totalBytes },
      };
    }
    return {
      sourceType: "local",
      url: fallbackPath,
      localPath: abs,
      mimeType: "video/mp4",
      expectedBytes: stat.size,
      fileName,
      supportsRange: true,
    };
  }

  throw new SourceUnavailableError("No downloadable source is available for this title.");
}

function guessMime(p: string): string {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".m3u8") return "application/vnd.apple.mpegurl";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".mkv") return "video/x-matroska";
  return "video/mp4";
}
