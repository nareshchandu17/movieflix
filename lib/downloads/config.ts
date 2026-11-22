/**
 * Download engine configuration.
 * All values are env-overridable; defaults are safe for development.
 */

export const DOWNLOAD_STORAGE_ROOT =
  process.env.DOWNLOAD_STORAGE_DIR || "storage/downloads";

// Per-user storage quota in bytes (default 8 GiB)
export const DEFAULT_USER_QUOTA_BYTES = parseInt(
  process.env.DOWNLOAD_USER_QUOTA_BYTES || String(8 * 1024 * 1024 * 1024),
  10
);

// Max simultaneous downloads per user / globally
export const MAX_CONCURRENT_DOWNLOADS = parseInt(
  process.env.DOWNLOAD_MAX_CONCURRENT || "2",
  10
);

// Chunk size for streaming writes
export const DOWNLOAD_CHUNK_SIZE = 256 * 1024;

// Optional throughput cap in bytes/sec (0 = unlimited). Useful for making
// progress observable on fast local sources. Real bytes, just paced.
export const DOWNLOAD_RATE_LIMIT_BPS = parseInt(
  process.env.DOWNLOAD_RATE_LIMIT_BPS || "0",
  10
);

// HTTP timeouts
export const SOURCE_CONNECT_TIMEOUT_MS = 15_000;
export const SOURCE_IDLE_TIMEOUT_MS = 60_000;

// Retry policy
export const MAX_RETRY_ATTEMPTS = 5;
export const RETRY_BASE_DELAY_MS = 2_000;
export const RETRY_MAX_DELAY_MS = 60_000;

// Progress persistence throttle to Mongo
export const PROGRESS_PERSIST_INTERVAL_MS = 2_000;

/**
 * Hosts that remote download sources may resolve to. Prevents SSRF:
 * arbitrary user-supplied URLs are never fetched. Comma-separated list,
 * e.g. "cdn.moviefix.example.com,storage.googleapis.com".
 */
export const ALLOWED_REMOTE_HOSTS = (process.env.DOWNLOAD_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

/**
 * Extra authorized asset map: JSON object mapping contentKey -> absolute path
 * under public/ or an allowlisted remote URL.
 * e.g. DOWNLOAD_ASSET_MAP='{"movie:1582770":"/movies/durandhar-the-revenge.mp4"}'
 */
export function getConfiguredAsset(contentKey: string): string | null {
  const raw = process.env.DOWNLOAD_ASSET_MAP;
  if (!raw) return null;
  try {
    const map = JSON.parse(raw) as Record<string, string>;
    return map[contentKey] || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Synthetic size model
// ---------------------------------------------------------------------------
// When no real per-title asset exists, downloads resolve to a generated file:
// the canonical playable asset's bytes repeated to a quality-appropriate size.
// Sizes are deterministic per contentKey so a title always reports the same
// file size, and they scale with the requested quality tier.

/** Force an exact generated size (bytes). 0 = use quality tiers. For tests. */
export const SYNTHETIC_SIZE_OVERRIDE = parseInt(
  process.env.DOWNLOAD_SYNTHETIC_SIZE_BYTES || "0",
  10
);

const MB = 1024 * 1024;
const GB = 1024 * MB;

// [minBytes, maxBytes] per quality tier — realistic for ~2h compressed video
const SIZE_TIERS: Record<string, [number, number]> = {
  "sd 480p": [600 * MB, 900 * MB],
  "hd 720p": [1200 * MB, 2000 * MB],
  "hd 1080p": [2500 * MB, 4500 * MB],
  "ultra hd 4k": [6000 * MB, 12000 * MB],
  auto: [2000 * MB, 4000 * MB],
};

function qualityTier(quality: string): [number, number] {
  const q = (quality || "Auto").toLowerCase();
  if (q.includes("4k") || q.includes("2160")) return SIZE_TIERS["ultra hd 4k"];
  if (q.includes("1080")) return SIZE_TIERS["hd 1080p"];
  if (q.includes("720")) return SIZE_TIERS["hd 720p"];
  if (q.includes("480") || q.includes("sd")) return SIZE_TIERS["sd 480p"];
  return SIZE_TIERS.auto;
}

/** Deterministic synthetic size for a piece of content at a given quality. */
export function syntheticSizeFor(contentKey: string, quality: string): number {
  if (SYNTHETIC_SIZE_OVERRIDE > 0) return SYNTHETIC_SIZE_OVERRIDE;
  const [lo, hi] = qualityTier(quality);
  // Stable hash of contentKey -> position within the tier range
  let h = 0;
  for (let i = 0; i < contentKey.length; i++) {
    h = (h * 31 + contentKey.charCodeAt(i)) >>> 0;
  }
  const frac = (h % 1000) / 1000;
  return Math.floor(lo + (hi - lo) * frac);
}
