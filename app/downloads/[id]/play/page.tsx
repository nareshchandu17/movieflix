"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, HardDriveDownload, WifiOff } from "lucide-react";
import { PlayerRoot } from "@/features/watch/components/player/PlayerRoot";
import {
  getOfflineObjectUrl,
  syncDownloadToOPFS,
  supportsOPFS,
} from "@/lib/downloads-client";

interface DownloadMeta {
  id: string;
  title: string;
  contentType: string;
  status: string;
  fileUrl: string | null;
  fileSizeBytes: number | null;
  mimeType: string;
}

export default function DownloadPlayPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [meta, setMeta] = useState<DownloadMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [playingOffline, setPlayingOffline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const res = await fetch(`/api/downloads/${id}`, { cache: "no-store" });
        if (!res.ok) {
          if (res.status === 401) {
            router.push("/auth/login");
            return;
          }
          setError("Download not found or not completed.");
          return;
        }
        const data = await res.json();
        const d = data.download as DownloadMeta;
        if (cancelled) return;
        setMeta(d);

        if (d.status !== "COMPLETED" || !d.fileUrl) {
          setError("This download is not completed yet.");
          return;
        }

        // Prefer a genuine offline copy in OPFS when available
        const offlineUrl = await getOfflineObjectUrl(id);
        if (cancelled) return;
        if (offlineUrl) {
          objectUrlRef.current = offlineUrl;
          setPlayUrl(offlineUrl);
          setPlayingOffline(true);
          return;
        }

        // Otherwise stream from server storage (Range-capable endpoint)
        const streamUrl = `/api/downloads/${id}/file`;
        setPlayUrl(streamUrl);

        // Background-sync to OPFS for future offline playback
        if (supportsOPFS() && d.fileSizeBytes && d.fileSizeBytes > 0) {
          setSyncing(true);
          syncDownloadToOPFS(id, streamUrl, d.fileSizeBytes)
            .catch(() => {})
            .finally(() => {
              if (!cancelled) setSyncing(false);
            });
        }
      } catch {
        if (!cancelled) setError("Failed to load download.");
      }
    }

    init();
    return () => {
      cancelled = true;
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (error) {
    return (
      <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6">
        <p className="text-zinc-400 mb-6">{error}</p>
        <button
          onClick={() => router.push("/downloads")}
          className="px-6 py-3 bg-[#E50914] rounded-full text-sm font-bold hover:bg-[#f40612] transition-colors"
        >
          Back to Downloads
        </button>
      </div>
    );
  }

  if (!meta || !playUrl) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <div className="text-sm text-zinc-500">Loading…</div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] bg-black flex flex-col">
      <div className="flex items-center gap-3 px-4 py-2 bg-[#0a0a0a] border-b border-white/5">
        <button
          onClick={() => router.push("/downloads")}
          className="p-2 rounded-full hover:bg-white/10 transition-colors"
          aria-label="Back to downloads"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold truncate">{meta.title}</div>
          <div className="text-[11px] text-zinc-500 flex items-center gap-2">
            {playingOffline ? (
              <span className="flex items-center gap-1 text-emerald-400">
                <WifiOff size={11} /> Playing from offline copy
              </span>
            ) : (
              <span>Streaming from your downloads</span>
            )}
            {syncing && (
              <span className="flex items-center gap-1 text-amber-400">
                <HardDriveDownload size={11} className="animate-pulse" /> Saving offline copy…
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex-1 min-h-0">
        <PlayerRoot
          contentId={id}
          url={playUrl}
          title={meta.title}
          type={meta.contentType === "movie" ? "movie" : "series"}
          contentData={{ title: meta.title, downloaded: true }}
        />
      </div>
    </div>
  );
}
