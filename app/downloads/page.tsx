"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Download,
  HardDrive,
  Play,
  Trash2,
  X,
  Info,
  Film,
  Search,
  Clock,
  Calendar,
  Loader2,
  ShieldCheck,
  WifiOff,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";
import { useOfflineDownloads } from "@/hooks/useOfflineDownloads";
import {
  OfflineDownloadMeta,
  MAX_SLOTS,
  MAX_QUOTA_MB,
  formatBytes,
  formatQuotaMB,
  formatSpeed,
  getDaysUntilExpiry,
} from "@/lib/offline-downloads-db";
import { toast } from "sonner";

const SEGMENT_COLORS = [
  "bg-emerald-500",
  "bg-sky-500",
  "bg-violet-500",
  "bg-amber-500",
  "bg-rose-500",
];

function getPosterUrl(posterPath: string | null): string | null {
  if (!posterPath) return null;
  if (posterPath.startsWith("http://") || posterPath.startsWith("https://")) {
    return posterPath;
  }
  return `https://image.tmdb.org/t/p/w500${posterPath}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function DownloadsPage() {
  const {
    initialized,
    loading,
    items,
    activeDownloads,
    failedDownloads,
    quota,
    cancelDownload,
    retryDownload,
    dismissFailed,
    removeDownload,
    getPlaybackBlob,
  } = useOfflineDownloads();

  const [isOffline, setIsOffline] = useState(false);
  const [hoveredSegment, setHoveredSegment] = useState<OfflineDownloadMeta | null>(null);
  const [playingMovie, setPlayingMovie] = useState<OfflineDownloadMeta | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [loadingPlayer, setLoadingPlayer] = useState(false);

  // Live offline detection via navigator.onLine
  useEffect(() => {
    const syncOnlineStatus = () => setIsOffline(!navigator.onLine);
    syncOnlineStatus();
    window.addEventListener("online", syncOnlineStatus);
    window.addEventListener("offline", syncOnlineStatus);
    return () => {
      window.removeEventListener("online", syncOnlineStatus);
      window.removeEventListener("offline", syncOnlineStatus);
    };
  }, []);

  const closePlayer = useCallback(() => {
    setPlaybackUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setPlayingMovie(null);
    setLoadingPlayer(false);
  }, []);

  // Ensure object URL is revoked if user navigates away while modal is open
  useEffect(() => {
    return () => {
      if (playbackUrl) {
        URL.revokeObjectURL(playbackUrl);
      }
    };
  }, [playbackUrl]);

  // Close player on Escape key
  useEffect(() => {
    if (!playingMovie) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePlayer();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playingMovie, closePlayer]);

  const handlePlay = async (movie: OfflineDownloadMeta) => {
    setLoadingPlayer(true);
    setPlayingMovie(movie);
    try {
      const blob = await getPlaybackBlob(movie.movieId);
      if (!blob) {
        toast.error("Offline preview file was not found in IndexedDB. Please re-download.");
        closePlayer();
        return;
      }
      const url = URL.createObjectURL(blob);
      setPlaybackUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (err) {
      console.error("[downloads] Playback error:", err);
      toast.error("Failed to open cached offline preview.");
      closePlayer();
    } finally {
      setLoadingPlayer(false);
    }
  };

  const handleDelete = async (movie: OfflineDownloadMeta) => {
    if (playingMovie?.movieId === movie.movieId) {
      closePlayer();
    }
    await removeDownload(movie.movieId);
  };

  const noticeText = `TMDB Demo Mode — Full copyrighted feature films are not hosted. Playing cached offline preview (${quota.remainingSlots} of ${MAX_SLOTS} downloads remaining).`;

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white pt-24 pb-20 px-4 sm:px-6 lg:px-10">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header & Quota Overview */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs text-neutral-300">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Zero-Server-Bandwidth • Browser IndexedDB Storage</span>
              </div>
              {isOffline && (
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-xs font-medium text-emerald-300">
                  <WifiOff className="w-3.5 h-3.5 animate-pulse" />
                  <span>Offline Mode — Playing from local IndexedDB cache</span>
                </div>
              )}
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              Offline Downloads
            </h1>
            <p className="text-sm text-neutral-400 mt-1">
              Cached directly on this device for instant offline preview playback.
            </p>
          </div>

          <div className="w-full md:w-[430px] rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="inline-flex items-center gap-2 text-neutral-300 font-medium">
                <HardDrive className="w-4 h-4 text-red-500" />
                Demo Storage Quota
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                {quota.remainingSlots}/{quota.maxSlots} available
              </span>
            </div>

            {/* macOS / iOS-style Segmented Storage Bar */}
            <div className="relative">
              <div className="flex h-3 w-full rounded-full bg-white/10 overflow-hidden gap-[2px] p-[1px]">
                {items.map((movie, idx) => {
                  const widthPct = Math.max(
                    1.5,
                    (movie.allocatedMB / MAX_QUOTA_MB) * 100
                  );
                  const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
                  return (
                    <button
                      key={movie.movieId}
                      type="button"
                      onMouseEnter={() => setHoveredSegment(movie)}
                      onMouseLeave={() => setHoveredSegment(null)}
                      onFocus={() => setHoveredSegment(movie)}
                      onBlur={() => setHoveredSegment(null)}
                      title={`${movie.title} • ${formatQuotaMB(movie.allocatedMB)}`}
                      aria-label={`${movie.title} uses ${formatQuotaMB(movie.allocatedMB)}`}
                      className={`${color} h-full first:rounded-l-full last:rounded-r-full transition-opacity hover:opacity-85 cursor-pointer shrink-0`}
                      style={{ width: `${widthPct}%` }}
                    />
                  );
                })}
                {quota.remainingMB > 0 && (
                  <div
                    className="flex-1 h-full bg-white/[0.06] rounded-r-full"
                    title={`Free • ${formatQuotaMB(quota.remainingMB)}`}
                  />
                )}
              </div>

              {hoveredSegment && (
                <div className="mt-2 inline-flex items-center gap-2 rounded-lg bg-black/80 border border-white/15 px-2.5 py-1 text-[11px] text-white">
                  <span className="font-medium truncate max-w-[200px]">
                    {hoveredSegment.title}
                  </span>
                  <span className="text-neutral-400">•</span>
                  <span className="font-semibold text-emerald-300">
                    {formatQuotaMB(hoveredSegment.allocatedMB)}
                  </span>
                </div>
              )}
            </div>

            {items.length > 0 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-neutral-400">
                {items.map((movie, idx) => (
                  <span key={movie.movieId} className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}`}
                    />
                    <span className="truncate max-w-[110px] text-neutral-300">
                      {movie.title}
                    </span>
                    <span>{formatQuotaMB(movie.allocatedMB)}</span>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-neutral-400 pt-0.5">
              <span>
                <strong className="text-white">{formatQuotaMB(quota.usedMB)}</strong>{" "}
                of {formatQuotaMB(quota.maxQuotaMB)} used
              </span>
              <span>{formatQuotaMB(quota.remainingMB)} free</span>
            </div>
          </div>
        </div>

        {/* Honest TMDB Demo Notice Banner */}
        <div className="flex items-start gap-3 rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 text-sm text-amber-200">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" />
          <p>{noticeText}</p>
        </div>

        {/* Active In-Progress Downloads (Real ReadableStream Chunks) */}
        {activeDownloads.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-red-500" />
              Downloading Now ({activeDownloads.length})
            </h2>

            <div className="grid gap-4">
              {activeDownloads.map((task) => {
                const posterUrl = getPosterUrl(task.posterPath);
                return (
                  <div
                    key={task.movieId}
                    className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-2xl bg-white/[0.04] border border-white/10 p-4"
                  >
                    <div className="relative w-16 h-24 rounded-lg overflow-hidden bg-neutral-800 shrink-0">
                      {posterUrl ? (
                        <Image
                          src={posterUrl}
                          alt={task.title}
                          fill
                          sizes="64px"
                          className="object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-neutral-500">
                          <Film className="w-6 h-6" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="font-semibold text-white truncate">
                            {task.title}
                          </h3>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-[11px] font-medium text-blue-300">
                              Offline Preview Pack • TMDB Demo
                            </span>
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-white/10 border border-white/15 text-[11px] font-medium text-neutral-200">
                              {task.quality === "1080p" ? "1080p HD" : "720p Standard"}
                            </span>
                            <span className="text-xs text-neutral-400">
                              Allocated: {formatQuotaMB(task.allocatedMB)}
                            </span>
                          </div>
                        </div>

                        <button
                          onClick={() => cancelDownload(task.movieId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-xs font-medium transition-colors shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                          Cancel
                        </button>
                      </div>

                      <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-red-500 transition-all duration-150"
                          style={{ width: `${task.progress}%` }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-400">
                        <span>
                          {formatBytes(task.receivedBytes)}
                          {task.totalBytes > 0 ? ` / ${formatBytes(task.totalBytes)}` : ""}
                          {task.speedBps > 0 ? ` • ${formatSpeed(task.speedBps)}` : ""}
                        </span>
                        <span className="font-semibold text-white">{task.progress}%</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Interrupted / Failed Downloads with Clean Retry */}
        {failedDownloads.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-amber-300">
              <AlertTriangle className="w-4 h-4" />
              Download Interrupted ({failedDownloads.length})
            </h2>
            <div className="grid gap-3">
              {failedDownloads.map((failed) => (
                <div
                  key={failed.movieId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4"
                >
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-semibold text-white truncate">
                      {failed.movie.title}
                    </h3>
                    <p className="text-xs text-amber-200">
                      Download interrupted — {failed.errorMessage} ({failed.quality === "1080p" ? "1080p HD" : "720p Standard"} • {formatQuotaMB(failed.allocatedMB)})
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => retryDownload(failed.movieId)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                    <button
                      onClick={() => dismissFailed(failed.movieId)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-neutral-200 text-xs font-medium transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Saved Offline Movies */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              Saved on This Device ({items.length})
            </h2>
            {items.length > 0 && (
              <Link
                href="/search"
                className="text-xs text-neutral-400 hover:text-white transition-colors inline-flex items-center gap-1"
              >
                <Search className="w-3.5 h-3.5" />
                Browse more movies
              </Link>
            )}
          </div>

          {!initialized && loading ? (
            <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-12 flex flex-col items-center justify-center gap-3 text-neutral-400">
              <Loader2 className="w-6 h-6 animate-spin text-red-500" />
              <p className="text-sm">Loading offline downloads from IndexedDB…</p>
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl bg-white/[0.03] border border-dashed border-white/15 p-12 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                <Download className="w-7 h-7 text-neutral-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-white">
                  No offline downloads yet
                </h3>
                <p className="text-sm text-neutral-400 max-w-md mx-auto">
                  Open any movie page and click <strong className="text-white">Download</strong> to
                  cache an offline preview directly in your browser. Up to {MAX_SLOTS} movies (5.00 GB demo quota).
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link
                  href="/home"
                  className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-medium transition-colors"
                >
                  Browse Home
                </Link>
                <Link
                  href="/search"
                  className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white text-sm font-medium transition-colors inline-flex items-center gap-2"
                >
                  <Search className="w-4 h-4" />
                  Search Movies
                </Link>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {items.map((movie) => {
                const posterUrl = getPosterUrl(movie.posterPath);
                return (
                  <div
                    key={movie.movieId}
                    className="flex gap-4 rounded-2xl bg-white/[0.04] hover:bg-white/[0.06] border border-white/10 p-4 transition-colors"
                  >
                    <Link
                      href={`/movie/${movie.movieId}`}
                      className="relative w-24 h-36 rounded-xl overflow-hidden bg-neutral-800 shrink-0"
                    >
                      {posterUrl ? (
                        <Image
                          src={posterUrl}
                          alt={movie.title}
                          fill
                          sizes="96px"
                          className="object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-neutral-500">
                          <Film className="w-7 h-7" />
                        </div>
                      )}
                    </Link>

                    <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <Link
                          href={`/movie/${movie.movieId}`}
                          className="font-semibold text-white hover:text-red-400 transition-colors line-clamp-1"
                        >
                          {movie.title}
                        </Link>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-400">
                          {movie.releaseYear && (
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {movie.releaseYear}
                            </span>
                          )}
                          {movie.runtime ? (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {movie.runtime} min
                            </span>
                          ) : null}
                          <span className="text-white font-medium">
                            {formatQuotaMB(movie.allocatedMB)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-[11px] font-medium text-blue-300">
                            Offline Preview Pack • TMDB Demo
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-white/10 border border-white/15 text-[11px] font-medium text-neutral-200">
                            {movie.quality === "1080p" ? "1080p HD" : "720p Standard"}
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[11px] text-neutral-400">
                            Expires in {getDaysUntilExpiry(movie.downloadedAt)} days
                          </span>
                        </div>

                        <p className="text-[11px] text-neutral-500">
                          Saved {formatDate(movie.downloadedAt)} • Cached preview:{" "}
                          {formatBytes(movie.previewSizeBytes)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handlePlay(movie)}
                          className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-white text-black hover:bg-neutral-200 text-sm font-semibold transition-colors"
                        >
                          <Play className="w-4 h-4 fill-current" />
                          Play
                        </button>
                        <button
                          onClick={() => handleDelete(movie)}
                          title="Delete offline download"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-sm font-medium transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Offline Playback Modal */}
      {playingMovie && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onClick={closePlayer}
        >
          <div
            className="w-full max-w-4xl rounded-2xl bg-[#121218] border border-white/15 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-white/10">
              <div className="min-w-0">
                <h3 className="font-semibold text-white truncate">
                  {playingMovie.title}
                </h3>
                <p className="text-xs text-neutral-400">
                  Offline Preview Pack • TMDB Demo •{" "}
                  {formatQuotaMB(playingMovie.allocatedMB)} allocated
                </p>
              </div>
              <button
                onClick={closePlayer}
                aria-label="Close player"
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-start gap-2.5 px-5 py-2.5 bg-amber-500/10 border-b border-amber-500/20 text-xs text-amber-200">
              <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-400" />
              <span>{noticeText}</span>
            </div>

            <div className="relative bg-black aspect-video flex items-center justify-center">
              {loadingPlayer || !playbackUrl ? (
                <div className="flex flex-col items-center gap-2 text-neutral-400">
                  <Loader2 className="w-7 h-7 animate-spin text-red-500" />
                  <span className="text-xs">Loading video blob from IndexedDB…</span>
                </div>
              ) : (
                <video
                  src={playbackUrl}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
