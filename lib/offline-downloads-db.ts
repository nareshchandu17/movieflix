"use client";

/**
 * Native browser IndexedDB persistence & quota engine for MovieFlix Offline Downloads.
 * Zero external dependencies. Video blobs are stored locally on the user's device only
 * (zero server/Vercel bandwidth).
 */

export const MAX_SLOTS = 5;
export const MAX_QUOTA_MB = 5120; // 5.00 GB demo quota

/**
 * Verified CORS-enabled public Creative Commons sample MP4 (5.26 MB).
 * Verified via `curl -sI`:
 *   HTTP/1.1 200 OK
 *   Content-Length: 5510872
 *   Accept-Ranges: bytes
 *   Access-Control-Allow-Origin: *
 *   Cross-Origin-Resource-Policy: cross-origin
 */
export const SAMPLE_PREVIEW_URL =
  "https://raw.githubusercontent.com/mediaelement/mediaelement-files/master/big_buck_bunny.mp4";

const DB_NAME = "movieflix-offline-manager";
const DB_VERSION = 1;
const STORE_NAME = "movies";

export type DownloadQuality = "720p" | "1080p";

export interface OfflineDownloadMeta {
  movieId: string;
  title: string;
  posterPath: string | null;
  releaseYear: number | null;
  runtime: number | null;
  quality?: DownloadQuality;
  allocatedMB: number;
  previewSizeBytes: number;
  downloadedAt: string;
}

export const EXPIRY_DAYS = 30;

export function getDaysUntilExpiry(downloadedAt: string): number {
  const downloadedMs = Date.parse(downloadedAt);
  if (Number.isNaN(downloadedMs)) return EXPIRY_DAYS;
  const elapsedDays = Math.floor((Date.now() - downloadedMs) / (1000 * 60 * 60 * 24));
  return Math.max(0, EXPIRY_DAYS - elapsedDays);
}

export interface OfflineDownloadRecord extends OfflineDownloadMeta {
  videoBlob: Blob;
}

export interface OfflineQuotaSnapshot {
  count: number;
  maxSlots: number;
  remainingSlots: number;
  usedMB: number;
  maxQuotaMB: number;
  remainingMB: number;
  percentUsed: number;
}

/**
 * Deterministic, realistic allocated size (MB) per TMDB movie from runtime & quality.
 * - 720p Standard: ~7.5 MB/min (clamped 450..1850 MB, e.g. 115 min -> 863 MB)
 * - 1080p HD:      ~12.2 MB/min (clamped 700..2400 MB, e.g. 115 min -> 1403 MB / 1.37 GB)
 */
export function computeAllocatedMB(
  runtime?: number | null,
  quality: DownloadQuality = "720p"
): number {
  const validRuntime =
    typeof runtime === "number" && Number.isFinite(runtime) && runtime > 0
      ? runtime
      : 115;
  if (quality === "1080p") {
    return Math.min(2400, Math.max(700, Math.round(validRuntime * 12.2)));
  }
  return Math.min(1850, Math.max(450, Math.round(validRuntime * 7.5)));
}

export function computeQuotaSnapshot(
  items: Pick<OfflineDownloadMeta, "allocatedMB">[]
): OfflineQuotaSnapshot {
  const count = items.length;
  const usedMB = items.reduce(
    (sum, item) => sum + (Number.isFinite(item.allocatedMB) ? item.allocatedMB : 0),
    0
  );
  const remainingSlots = Math.max(0, MAX_SLOTS - count);
  const remainingMB = Math.max(0, MAX_QUOTA_MB - usedMB);
  const percentUsed = Math.min(100, Math.round((usedMB / MAX_QUOTA_MB) * 1000) / 10);

  return {
    count,
    maxSlots: MAX_SLOTS,
    remainingSlots,
    usedMB,
    maxQuotaMB: MAX_QUOTA_MB,
    remainingMB,
    percentUsed,
  };
}

export function formatQuotaMB(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return "0 MB";
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

function isIndexedDBAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDBAvailable()) {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "movieId" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB."));
  });
}

export async function getAllOfflineDownloads(): Promise<OfflineDownloadRecord[]> {
  if (!isIndexedDBAvailable()) return [];
  const db = await openDB();
  try {
    return await new Promise<OfflineDownloadRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as OfflineDownloadRecord[];
        rows.sort(
          (a, b) =>
            new Date(b.downloadedAt).getTime() - new Date(a.downloadedAt).getTime()
        );
        resolve(rows);
      };
      req.onerror = () => reject(req.error || new Error("Failed to read offline downloads."));
    });
  } finally {
    db.close();
  }
}

export async function getAllOfflineDownloadMeta(): Promise<OfflineDownloadMeta[]> {
  const records = await getAllOfflineDownloads();
  return records.map(({ videoBlob: _blob, ...meta }) => meta);
}

export async function getOfflineDownload(
  movieId: string
): Promise<OfflineDownloadRecord | null> {
  if (!isIndexedDBAvailable() || !movieId) return null;
  const db = await openDB();
  try {
    return await new Promise<OfflineDownloadRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(movieId);
      req.onsuccess = () => resolve((req.result as OfflineDownloadRecord) || null);
      req.onerror = () => reject(req.error || new Error("Failed to read offline download."));
    });
  } finally {
    db.close();
  }
}

export async function saveOfflineDownload(
  record: OfflineDownloadRecord
): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Failed to save offline download."));
      tx.onabort = () => reject(tx.error || new Error("Offline download transaction aborted."));
    });
  } finally {
    db.close();
  }
}

export async function deleteOfflineDownload(movieId: string): Promise<void> {
  if (!isIndexedDBAvailable() || !movieId) return;
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(movieId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Failed to delete offline download."));
      tx.onabort = () => reject(tx.error || new Error("Delete transaction aborted."));
    });
  } finally {
    db.close();
  }
}
