"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { getCsrfHeaders } from "@/lib/csrf-client";
import {
  MAX_QUOTA_MB,
  MAX_SLOTS,
  SAMPLE_PREVIEW_URL,
  DownloadQuality,
  OfflineDownloadMeta,
  OfflineQuotaSnapshot,
  computeAllocatedMB,
  computeQuotaSnapshot,
  deleteOfflineDownload,
  formatQuotaMB,
  getAllOfflineDownloadMeta,
  getOfflineDownload,
  saveOfflineDownload,
} from "@/lib/offline-downloads-db";

export interface DownloadMovieInput {
  movieId: string | number;
  title: string;
  posterPath?: string | null;
  releaseYear?: number | null;
  runtime?: number | null;
  quality?: DownloadQuality;
}

export interface ActiveOfflineDownload {
  movieId: string;
  title: string;
  posterPath: string | null;
  releaseYear: number | null;
  runtime: number | null;
  quality: DownloadQuality;
  allocatedMB: number;
  receivedBytes: number;
  totalBytes: number;
  progress: number; // 0-100
  speedBps: number;
  startedAt: number;
}

export interface FailedOfflineDownload {
  movieId: string;
  movie: DownloadMovieInput;
  quality: DownloadQuality;
  allocatedMB: number;
  errorMessage: string;
  failedAt: string;
}

interface StoreState {
  initialized: boolean;
  loading: boolean;
  items: OfflineDownloadMeta[];
  active: Record<string, ActiveOfflineDownload>;
  failed: Record<string, FailedOfflineDownload>;
}

const initialState: StoreState = {
  initialized: false,
  loading: false,
  items: [],
  active: {},
  failed: {},
};

let storeState: StoreState = { ...initialState };
const listeners = new Set<() => void>();
const abortControllers = new Map<string, AbortController>();
let loadPromise: Promise<void> | null = null;

function emit() {
  for (const listener of listeners) listener();
}

function setState(updater: (prev: StoreState) => StoreState) {
  storeState = updater(storeState);
  emit();
}

async function ensureLoaded(force = false): Promise<void> {
  if (typeof window === "undefined") return;
  if (storeState.initialized && !force) return;
  if (loadPromise && !force) return loadPromise;

  setState((prev) => ({ ...prev, loading: true }));
  loadPromise = getAllOfflineDownloadMeta()
    .then((items) => {
      setState((prev) => ({
        ...prev,
        initialized: true,
        loading: false,
        items,
      }));
    })
    .catch((err) => {
      console.error("[offline-downloads] Failed to load IndexedDB:", err);
      setState((prev) => ({ ...prev, initialized: true, loading: false }));
    })
    .finally(() => {
      loadPromise = null;
    });

  return loadPromise;
}

async function syncMetadataPost(meta: OfflineDownloadMeta) {
  try {
    await fetch("/api/downloads", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getCsrfHeaders(),
      },
      body: JSON.stringify({
        mode: "offline-meta",
        movieId: meta.movieId,
        title: meta.title,
        posterPath: meta.posterPath,
        releaseYear: meta.releaseYear,
        runtime: meta.runtime,
        allocatedMB: meta.allocatedMB,
        previewSizeBytes: meta.previewSizeBytes,
        downloadedAt: meta.downloadedAt,
      }),
    });
  } catch (err) {
    console.warn("[offline-downloads] Metadata sync skipped:", err);
  }
}

async function syncMetadataDelete(movieId: string) {
  try {
    await fetch(`/api/downloads?movieId=${encodeURIComponent(movieId)}`, {
      method: "DELETE",
      headers: {
        ...getCsrfHeaders(),
      },
    });
  } catch (err) {
    console.warn("[offline-downloads] Metadata delete sync skipped:", err);
  }
}

export function useOfflineDownloads() {
  const { data: session } = useSession();
  const isAuthenticated = Boolean(session?.user?.id);

  const [snapshot, setSnapshot] = useState<StoreState>(storeState);

  useEffect(() => {
    const onChange = () => setSnapshot(storeState);
    listeners.add(onChange);
    // Sync initial state in case store updated before mount
    setSnapshot(storeState);
    void ensureLoaded();
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const quota: OfflineQuotaSnapshot = useMemo(
    () => computeQuotaSnapshot(snapshot.items),
    [snapshot.items]
  );

  const activeList = useMemo(
    () => Object.values(snapshot.active),
    [snapshot.active]
  );

  const failedList = useMemo(
    () => Object.values(snapshot.failed),
    [snapshot.failed]
  );

  const dismissFailed = useCallback((movieId: string | number) => {
    const id = String(movieId);
    setState((prev) => {
      if (!(id in prev.failed)) return prev;
      const nextFailed = { ...prev.failed };
      delete nextFailed[id];
      return { ...prev, failed: nextFailed };
    });
  }, []);

  const isDownloaded = useCallback(
    (movieId: string | number) => {
      const id = String(movieId);
      return snapshot.items.some((item) => item.movieId === id);
    },
    [snapshot.items]
  );

  const getActiveDownload = useCallback(
    (movieId: string | number): ActiveOfflineDownload | null => {
      return snapshot.active[String(movieId)] || null;
    },
    [snapshot.active]
  );

  const refresh = useCallback(async () => {
    await ensureLoaded(true);
  }, []);

  const cancelDownload = useCallback((movieId: string | number) => {
    const id = String(movieId);
    const controller = abortControllers.get(id);
    if (controller) {
      controller.abort();
      abortControllers.delete(id);
    }
    setState((prev) => {
      if (!(id in prev.active)) return prev;
      const nextActive = { ...prev.active };
      delete nextActive[id];
      return { ...prev, active: nextActive };
    });
    toast.info("Download cancelled — no quota was deducted.");
  }, []);

  const startDownload = useCallback(
    async (movie: DownloadMovieInput): Promise<boolean> => {
      await ensureLoaded();

      const movieId = String(movie.movieId);
      const title = movie.title?.trim() || "Untitled Movie";
      const quality: DownloadQuality = movie.quality === "1080p" ? "1080p" : "720p";
      const allocatedMB = computeAllocatedMB(movie.runtime, quality);

      // Clear any previous failed entry cleanly before starting/retrying
      if (movieId in storeState.failed) {
        setState((prev) => {
          const nextFailed = { ...prev.failed };
          delete nextFailed[movieId];
          return { ...prev, failed: nextFailed };
        });
      }

      // Duplicate check
      if (storeState.items.some((item) => item.movieId === movieId)) {
        toast.info(`"${title}" is already downloaded.`);
        return false;
      }
      if (movieId in storeState.active) {
        toast.info(`"${title}" is already downloading.`);
        return false;
      }

      // Include both completed items AND currently active reservations when enforcing limits
      const reservedItems = [
        ...storeState.items,
        ...Object.values(storeState.active),
      ];
      const currentQuota = computeQuotaSnapshot(reservedItems);

      if (currentQuota.count >= MAX_SLOTS) {
        toast.error(
          `Download limit reached (${MAX_SLOTS}/${MAX_SLOTS} slots used). Delete a movie from /downloads first.`
        );
        return false;
      }
      if (currentQuota.usedMB + allocatedMB > MAX_QUOTA_MB) {
        toast.error(
          `Not enough demo quota: "${title}" needs ${formatQuotaMB(allocatedMB)}, only ${formatQuotaMB(currentQuota.remainingMB)} of 5.00 GB remaining.`
        );
        return false;
      }

      const controller = new AbortController();
      abortControllers.set(movieId, controller);
      const startedAt = Date.now();

      const initialTask: ActiveOfflineDownload = {
        movieId,
        title,
        posterPath: movie.posterPath ?? null,
        releaseYear: movie.releaseYear ?? null,
        runtime: movie.runtime ?? null,
        quality,
        allocatedMB,
        receivedBytes: 0,
        totalBytes: 0,
        progress: 0,
        speedBps: 0,
        startedAt,
      };

      setState((prev) => ({
        ...prev,
        active: { ...prev.active, [movieId]: initialTask },
      }));

      try {
        const response = await fetch(SAMPLE_PREVIEW_URL, {
          signal: controller.signal,
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error(`CDN responded with HTTP ${response.status}`);
        }
        if (!response.body) {
          throw new Error("Streaming response body is unavailable in this browser.");
        }

        const contentLengthHeader = response.headers.get("content-length");
        const parsedLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
        const totalBytes = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : 0;

        const reader = response.body.getReader();
        const chunks: BlobPart[] = [];
        let receivedBytes = 0;
        let lastUiUpdate = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;

          chunks.push(value);
          receivedBytes += value.byteLength;

          const now = Date.now();
          if (now - lastUiUpdate >= 80 || (totalBytes > 0 && receivedBytes >= totalBytes)) {
            lastUiUpdate = now;
            const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
            const speedBps = receivedBytes / elapsedSec;
            const progress =
              totalBytes > 0
                ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
                : 0;

            setState((prev) => {
              const current = prev.active[movieId];
              if (!current) return prev;
              return {
                ...prev,
                active: {
                  ...prev.active,
                  [movieId]: {
                    ...current,
                    receivedBytes,
                    totalBytes: totalBytes || receivedBytes,
                    progress,
                    speedBps,
                  },
                },
              };
            });
          }
        }

        // Guard against race where cancel ran right as the final chunk landed
        if (controller.signal.aborted || !abortControllers.has(movieId)) {
          return false;
        }

        const videoBlob = new Blob(chunks, { type: "video/mp4" });
        const downloadedAt = new Date().toISOString();

        const record = {
          movieId,
          title,
          posterPath: movie.posterPath ?? null,
          releaseYear: movie.releaseYear ?? null,
          runtime: movie.runtime ?? null,
          quality,
          allocatedMB,
          previewSizeBytes: videoBlob.size,
          downloadedAt,
          videoBlob,
        };

        await saveOfflineDownload(record);

        const { videoBlob: _blob, ...meta } = record;
        abortControllers.delete(movieId);

        setState((prev) => {
          const nextActive = { ...prev.active };
          delete nextActive[movieId];
          const deduped = prev.items.filter((i) => i.movieId !== movieId);
          return {
            ...prev,
            active: nextActive,
            items: [meta, ...deduped],
          };
        });

        // Lightweight metadata-only sync to MongoDB when authenticated (never uploads videoBlob)
        if (isAuthenticated) {
          void syncMetadataPost(meta);
        }

        toast.success(
          `Downloaded "${title}" (${formatQuotaMB(allocatedMB)} allocated • Offline Preview Pack).`
        );
        return true;
      } catch (err: any) {
        abortControllers.delete(movieId);
        setState((prev) => {
          const nextActive = { ...prev.active };
          delete nextActive[movieId];
          return { ...prev, active: nextActive };
        });

        if (err?.name === "AbortError") {
          return false;
        }

        const errorMessage =
          typeof navigator !== "undefined" && !navigator.onLine
            ? "You are offline. Reconnect and retry."
            : err?.message || "Network connection interrupted.";

        setState((prev) => ({
          ...prev,
          failed: {
            ...prev.failed,
            [movieId]: {
              movieId,
              movie: { ...movie, quality },
              quality,
              allocatedMB,
              errorMessage,
              failedAt: new Date().toISOString(),
            },
          },
        }));

        console.error("[offline-downloads] Download failed:", err);
        toast.error(`Download interrupted for "${title}" — click Retry on /downloads.`);
        return false;
      }
    },
    [isAuthenticated]
  );

  const removeDownload = useCallback(
    async (movieId: string | number) => {
      const id = String(movieId);
      const existing = storeState.items.find((i) => i.movieId === id);

      await deleteOfflineDownload(id);
      setState((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i.movieId !== id),
      }));

      if (isAuthenticated) {
        void syncMetadataDelete(id);
      }

      if (existing) {
        toast.success(
          `Removed "${existing.title}" — freed ${formatQuotaMB(existing.allocatedMB)} & restored 1 slot.`
        );
      } else {
        toast.success("Download removed.");
      }
    },
    [isAuthenticated]
  );

  const getPlaybackBlob = useCallback(async (movieId: string | number) => {
    const record = await getOfflineDownload(String(movieId));
    return record?.videoBlob || null;
  }, []);

  const retryDownload = useCallback(
    async (movieId: string | number): Promise<boolean> => {
      const id = String(movieId);
      const entry = storeState.failed[id];
      if (!entry) return false;
      dismissFailed(id);
      return await startDownload(entry.movie);
    },
    [dismissFailed, startDownload]
  );

  return {
    initialized: snapshot.initialized,
    loading: snapshot.loading,
    items: snapshot.items,
    activeDownloads: activeList,
    failedDownloads: failedList,
    quota,
    isDownloaded,
    getActiveDownload,
    startDownload,
    cancelDownload,
    retryDownload,
    dismissFailed,
    removeDownload,
    getPlaybackBlob,
    refresh,
  };
}
