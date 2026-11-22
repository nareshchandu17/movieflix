import mongoose from "mongoose";

// Download lifecycle states. Transitions are enforced by lib/downloads/engine.ts
export const DOWNLOAD_STATUSES = [
  "CREATED",
  "QUEUED",
  "RESOLVING_SOURCE",
  "DOWNLOADING",
  "PAUSING",
  "PAUSED",
  "RESUMING",
  "VERIFYING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "SOURCE_UNAVAILABLE",
] as const;

export type DownloadStatus = (typeof DOWNLOAD_STATUSES)[number];

// Statuses that count as "in-flight" for dedupe and queue scheduling
export const ACTIVE_DOWNLOAD_STATUSES: DownloadStatus[] = [
  "CREATED",
  "QUEUED",
  "RESOLVING_SOURCE",
  "DOWNLOADING",
  "PAUSING",
  "PAUSED",
  "RESUMING",
  "VERIFYING",
];

export const TERMINAL_DOWNLOAD_STATUSES: DownloadStatus[] = [
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "SOURCE_UNAVAILABLE",
];

const DownloadSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },

    // What is being downloaded
    contentType: { type: String, enum: ["movie", "series", "episode"], required: true },
    contentId: { type: String, required: true }, // TMDB id or Mongo _id as string
    contentKey: { type: String, required: true }, // dedupe key, e.g. "movie:1582770" / "episode:abc:s1:e4"
    title: { type: String, required: true },
    subtitle: { type: String, default: "" },
    posterUrl: { type: String, default: "" },
    year: { type: Number },
    seasonNumber: { type: Number },
    episodeNumber: { type: Number },
    episodeTitle: { type: String },

    quality: { type: String, default: "Auto" },
    status: { type: String, enum: DOWNLOAD_STATUSES, default: "CREATED", index: true },

    // Resolved source (populated by the engine; only allowlisted/internal URLs are ever stored)
    sourceType: { type: String, enum: ["local", "remote"], default: "local" },
    sourceUrl: { type: String, default: "" }, // remote URL or internal path like "/watchparty.mp4"
    localSourcePath: { type: String, default: "" }, // absolute path when sourceType === "local"

    // Output file
    fileName: { type: String, required: true },
    mimeType: { type: String, default: "video/mp4" },
    storagePath: { type: String, default: "" }, // relative path under storage root, set on COMPLETED
    tempPath: { type: String, default: "" }, // relative .part path while in-flight

    // Byte-accurate progress (never fabricated)
    expectedBytes: { type: Number, default: null },
    downloadedBytes: { type: Number, default: 0, min: 0 },
    progress: { type: Number, default: 0, min: 0, max: 100 },
    speedBps: { type: Number, default: 0, min: 0 },
    etaSeconds: { type: Number, default: null },

    // Resume metadata
    supportsRange: { type: Boolean, default: false },
    etag: { type: String, default: "" },
    lastModified: { type: Date, default: null },

    // Retry bookkeeping
    retryCount: { type: Number, default: 0 },
    maxRetries: { type: Number, default: 5 },
    nextRetryAt: { type: Date, default: null },
    errorCode: { type: String, default: "" },
    errorMessage: { type: String, default: "" },

    // Queue ordering
    queuePosition: { type: Number, default: 0 },
    autoQueued: { type: Boolean, default: false }, // true when created by smart-download automation

    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    pausedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Scheduler scans queued jobs in creation order
DownloadSchema.index({ status: 1, createdAt: 1 });
// Per-user listing
DownloadSchema.index({ userId: 1, status: 1, createdAt: -1 });
// Dedupe: at most one ACTIVE job per user+content. Terminal states are excluded so
// a completed download does not block re-downloading after deletion.
DownloadSchema.index(
  { userId: 1, contentKey: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ACTIVE_DOWNLOAD_STATUSES } },
    name: "uniq_active_download_per_content",
  }
);

// Ensure any cached model is replaced in development
if (process.env.NODE_ENV === "development" && mongoose.models.Download) {
  delete mongoose.models.Download;
}

export default mongoose.models.Download ||
  mongoose.model("Download", DownloadSchema);
