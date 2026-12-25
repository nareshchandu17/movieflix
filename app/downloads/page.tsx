"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, Download, HardDrive, Wifi, Settings, Play, Pause, X, Check, Trash2, AlertCircle, Zap, Globe, Shield, Smartphone, RotateCcw } from "lucide-react";
import { getCsrfHeaders } from "@/lib/csrf-client";
import Image from "next/image";

// ---------------------------------------------------------------------------
// API types
// ---------------------------------------------------------------------------

type DownloadStatus =
  | "CREATED" | "QUEUED" | "RESOLVING_SOURCE" | "DOWNLOADING" | "PAUSING"
  | "PAUSED" | "RESUMING" | "VERIFYING" | "COMPLETED" | "FAILED"
  | "CANCELLED" | "SOURCE_UNAVAILABLE";

interface DownloadJob {
  id: string;
  contentType: "movie" | "series" | "episode";
  contentId: string;
  title: string;
  subtitle: string;
  posterUrl: string;
  year: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string;
  quality: string;
  status: DownloadStatus;
  expectedBytes: number | null;
  downloadedBytes: number;
  progress: number;
  speedBps: number;
  etaSeconds: number | null;
  fileName: string;
  mimeType: string;
  fileUrl: string | null;
  fileSizeBytes: number | null;
  errorCode: string;
  errorMessage: string;
  autoQueued: boolean;
  createdAt: string;
  completedAt: string | null;
}

interface DownloadStats {
  downloading: number;
  queued: number;
  paused: number;
  completed: number;
  failed: number;
  cancelled: number;
  storageUsedBytes: number;
  totalItems: number;
  breakdown: Array<{ contentType: string; bytes: number; count: number }>;
}

interface Preferences {
  quality: string;
  wifiOnly: boolean;
  autoDeleteWatched: boolean;
  smartDownloads: boolean;
  smartCleanup: boolean;
  travelModeAutoDetect: boolean;
  downloadRecommendations: boolean;
  mobileDataQualityCap: boolean;
}

interface Recommendation {
  _id: string;
  tmdbId?: number;
  title?: string;
  name?: string;
  posterUrl?: string;
  poster_path?: string;
  year?: number;
  release_date?: string;
  first_air_date?: string;
  genres?: string[];
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return "";
  return `${formatBytes(bps)}/s`;
}

function formatEta(seconds: number | null): string {
  if (seconds == null || seconds <= 0) return "";
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const mins = Math.ceil(seconds / 60);
  if (mins < 60) return `${mins} min left`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m left` : `${hours}h left`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const ACTIVE_STATUSES: DownloadStatus[] = [
  "CREATED", "QUEUED", "RESOLVING_SOURCE", "DOWNLOADING", "PAUSING",
  "PAUSED", "RESUMING", "VERIFYING",
];

function isActive(s: DownloadStatus) {
  return ACTIVE_STATUSES.includes(s);
}

function cardStatus(s: DownloadStatus): "downloading" | "paused" | "queued" | "failed" {
  if (s === "PAUSED") return "paused";
  if (s === "QUEUED" || s === "CREATED") return "queued";
  if (s === "FAILED" || s === "SOURCE_UNAVAILABLE" || s === "CANCELLED") return "failed";
  return "downloading";
}

function statusLabel(s: DownloadStatus): string {
  switch (s) {
    case "QUEUED": return "Queued";
    case "CREATED": return "Queued";
    case "RESOLVING_SOURCE": return "Resolving source";
    case "DOWNLOADING": return "Downloading";
    case "PAUSING": return "Pausing";
    case "PAUSED": return "Paused";
    case "RESUMING": return "Resuming";
    case "VERIFYING": return "Verifying";
    case "COMPLETED": return "Completed";
    case "FAILED": return "Failed";
    case "CANCELLED": return "Cancelled";
    case "SOURCE_UNAVAILABLE": return "Source unavailable";
    default: return s;
  }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function DownloadsPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"queue" | "recommendations" | "travel" | "storage" | "settings">("queue");

  const [downloads, setDownloads] = useState<DownloadJob[]>([]);
  const [stats, setStats] = useState<DownloadStats | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [quotaBytes, setQuotaBytes] = useState<number>(8 * 1024 * 1024 * 1024);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [recLoading, setRecLoading] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [smartBannerDismissed, setSmartBannerDismissed] = useState(false);
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  // ---- data fetching -------------------------------------------------------

  const fetchDownloads = useCallback(async (initial = false) => {
    try {
      const res = await fetch("/api/downloads", { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 401) {
          router.push("/auth/login");
          return;
        }
        return;
      }
      const data = await res.json();
      setDownloads(data.downloads || []);
      setStats(data.stats || null);
      setPrefs(data.preferences || null);
      setQuotaBytes(data.limits?.quotaBytes ?? 8 * 1024 * 1024 * 1024);
    } catch {
      // network blip — keep last state
    } finally {
      if (initial) setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    fetchDownloads(true);
    pollRef.current = setInterval(() => fetchDownloads(false), 2000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchDownloads]);

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    setIsOnline(navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const fetchRecommendations = useCallback(async () => {
    if (recommendations.length > 0 || recLoading) return;
    setRecLoading(true);
    try {
      const res = await fetch("/api/recommendations", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setRecommendations(Array.isArray(data.data) ? data.data : []);
    } catch {
      // ignore
    } finally {
      setRecLoading(false);
    }
  }, [recommendations.length, recLoading]);

  useEffect(() => {
    if (activeTab === "recommendations") fetchRecommendations();
  }, [activeTab, fetchRecommendations]);

  // ---- actions -------------------------------------------------------------

  const setBusy = (id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id); else next.delete(id);
      return next;
    });
  };

  const control = async (id: string, action: "pause" | "resume" | "cancel" | "retry") => {
    setBusy(id, true);
    try {
      const res = await fetch(`/api/downloads/${id}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getCsrfHeaders() },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) toast.error(data?.error || `Could not ${action} download.`);
      else {
        const labels: Record<string, string> = {
          pause: "Download paused.",
          resume: "Download resumed.",
          cancel: "Download cancelled.",
          retry: "Retrying download.",
        };
        toast.success(labels[action]);
      }
      await fetchDownloads();
    } catch {
      toast.error("Network error.");
    } finally {
      setBusy(id, false);
    }
  };

  const removeDownload = async (id: string) => {
    setBusy(id, true);
    try {
      const res = await fetch(`/api/downloads/${id}`, {
        method: "DELETE",
        headers: getCsrfHeaders(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(data?.error || "Could not delete download.");
      } else {
        toast.success("Download deleted.");
      }
      await fetchDownloads();
    } catch {
      toast.error("Network error.");
    } finally {
      setBusy(id, false);
    }
  };

  const savePrefs = async (patch: Partial<Preferences>) => {
    const previous = prefs;
    const optimistic = { ...(prefs || ({} as Preferences)), ...patch } as Preferences;
    setPrefs(optimistic);
    try {
      const res = await fetch("/api/downloads/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getCsrfHeaders() },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.preferences) setPrefs(data.preferences);
    } catch {
      setPrefs(previous);
      toast.error("Could not save preference.");
    }
  };

  const pauseAll = async () => {
    const targets = downloads.filter((d) => d.status === "DOWNLOADING" || d.status === "RESUMING" || d.status === "RESOLVING_SOURCE");
    await Promise.all(targets.map((d) => control(d.id, "pause")));
  };

  const resumeAll = async () => {
    const targets = downloads.filter((d) => d.status === "PAUSED" || d.status === "FAILED");
    await Promise.all(
      targets.map((d) => control(d.id, d.status === "FAILED" ? "retry" : "resume"))
    );
  };

  const smartCleanup = async () => {
    // Real cleanup: remove failed/cancelled/unavailable jobs (temp files only —
    // completed downloads are never touched by this action)
    const targets = downloads.filter(
      (d) => d.status === "FAILED" || d.status === "CANCELLED" || d.status === "SOURCE_UNAVAILABLE"
    );
    if (targets.length === 0) {
      toast.info("Nothing to clean up.");
      return;
    }
    await Promise.all(targets.map((d) => removeDownload(d.id)));
    toast.success(`Cleaned up ${targets.length} failed/cancelled download${targets.length === 1 ? "" : "s"}.`);
  };

  const startRecommendationDownload = async (rec: Recommendation) => {
    const contentId = rec.tmdbId ? String(rec.tmdbId) : rec._id;
    const isSeries = !!(rec.first_air_date || rec.name);
    try {
      const res = await fetch("/api/downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getCsrfHeaders() },
        body: JSON.stringify({
          contentType: isSeries ? "series" : "movie",
          contentId,
          title: rec.title || rec.name || "Untitled",
          subtitle: isSeries ? "Series" : "Movie",
          posterUrl: rec.posterUrl || (rec.poster_path ? `https://image.tmdb.org/t/p/w500${rec.poster_path}` : ""),
          year:
            typeof rec.year === "number" && Number.isFinite(rec.year)
              ? rec.year
              : (rec.release_date || rec.first_air_date)
                ? parseInt((rec.release_date || rec.first_air_date || "").slice(0, 4), 10) || undefined
                : undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || "Could not start download.");
        return;
      }
      toast.success(data?.created ? "Added to downloads." : "Already in your downloads.");
      setActiveTab("queue");
      await fetchDownloads();
    } catch {
      toast.error("Network error.");
    }
  };

  // ---- derived data --------------------------------------------------------

  const activeDownloads = downloads.filter((d) => isActive(d.status));
  const completedDownloads = downloads.filter((d) => d.status === "COMPLETED");
  const failedDownloads = downloads.filter((d) => d.status === "FAILED" || d.status === "SOURCE_UNAVAILABLE");

  const totalSpeed = activeDownloads.reduce((sum, d) => sum + (d.speedBps || 0), 0);
  const smartQueuedCount = downloads.filter((d) => d.autoQueued && d.status === "QUEUED").length;
  const showSmartBanner = !smartBannerDismissed && smartQueuedCount > 0;

  const storageUsedGB = stats ? stats.storageUsedBytes / (1024 * 1024 * 1024) : 0;
  const quotaGB = quotaBytes / (1024 * 1024 * 1024);

  const sidebarCount = stats ? stats.downloading + stats.queued : 0;

  const qualityLabel = prefs?.quality && prefs.quality !== "Auto" ? prefs.quality : "Auto";

  const Toggle = ({ on, onClick, disabled }: { on: boolean; onClick: () => void; disabled?: boolean }) => (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`w-[40px] h-[22px] rounded-[11px] relative cursor-pointer transition-colors flex-shrink-0 ${on ? 'bg-[#E50914]' : 'bg-[#333]'} ${disabled ? 'opacity-50' : ''}`}
    >
      <div className={`absolute top-[3px] w-4 h-4 rounded-full bg-white transition-transform ${on ? 'left-[20px]' : 'left-[3px]'}`}></div>
    </button>
  );

  const QualityBadge = ({ children, red }: { children: React.ReactNode; red?: boolean }) => (
    <span className={`px-2 py-1 text-[10px] font-bold uppercase rounded ${red ? 'bg-[#E50914]/10 text-[#E50914]' : 'bg-[#252525] border border-[#2A2A2A] text-[#808080] font-medium'}`}>
      {children}
    </span>
  );

  // -------------------------------------------------------------------------

  return (
    <div className="min-h-screen bg-[#141414] text-white font-['DM_Sans']">
      <div className="flex h-screen">
        {/* Sidebar — matches /account */}
        <aside className="w-[210px] min-w-[210px] bg-[#0a0a0a] border-r border-[#2A2A2A] flex flex-col overflow-y-auto">
          <div className="py-6 pb-2">
            <div className="text-[10px] font-semibold tracking-[2px] text-[#6B6B6B] px-[18px] pb-2 uppercase">
              Downloads
            </div>

            <button
              className={`w-full flex items-center gap-[11px] px-[18px] py-[10px] relative transition-colors text-[13px] ${
                activeTab === "queue"
                  ? "text-white font-medium bg-[rgba(229,9,20,0.06)]"
                  : "text-[#B3B3B3] hover:bg-[#1F1F1F] hover:text-white"
              }`}
              onClick={() => setActiveTab("queue")}
            >
              <Download className="w-4 h-4 opacity-50" />
              My Downloads
              {activeTab === "queue" && (
                <>
                  <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#E50914] rounded-r-[2px]" />
                  {sidebarCount > 0 && (
                    <span className="ml-auto bg-[#E50914] text-white text-[10px] font-bold px-2 py-0.5 rounded">
                      {sidebarCount}
                    </span>
                  )}
                </>
              )}
            </button>

            <button
              className={`w-full flex items-center gap-[11px] px-[18px] py-[10px] relative transition-colors text-[13px] ${
                activeTab === "recommendations"
                  ? "text-white font-medium bg-[rgba(229,9,20,0.06)]"
                  : "text-[#B3B3B3] hover:bg-[#1F1F1F] hover:text-white"
              }`}
              onClick={() => setActiveTab("recommendations")}
            >
              <Zap className="w-4 h-4 opacity-50" />
              Smart Picks
              {activeTab === "recommendations" && (
                <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#E50914] rounded-r-[2px]" />
              )}
            </button>

            <button
              className={`w-full flex items-center gap-[11px] px-[18px] py-[10px] relative transition-colors text-[13px] ${
                activeTab === "travel"
                  ? "text-white font-medium bg-[rgba(229,9,20,0.06)]"
                  : "text-[#B3B3B3] hover:bg-[#1F1F1F] hover:text-white"
              }`}
              onClick={() => setActiveTab("travel")}
            >
              <Globe className="w-4 h-4 opacity-50" />
              Travel Mode
              {activeTab === "travel" && (
                <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#E50914] rounded-r-[2px]" />
              )}
            </button>

            <button
              className={`w-full flex items-center gap-[11px] px-[18px] py-[10px] relative transition-colors text-[13px] ${
                activeTab === "storage"
                  ? "text-white font-medium bg-[rgba(229,9,20,0.06)]"
                  : "text-[#B3B3B3] hover:bg-[#1F1F1F] hover:text-white"
              }`}
              onClick={() => setActiveTab("storage")}
            >
              <HardDrive className="w-4 h-4 opacity-50" />
              Storage
              {activeTab === "storage" && (
                <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#E50914] rounded-r-[2px]" />
              )}
            </button>

            <div className="border-t border-[#2A2A2A] my-[10px]" />
            <div className="text-[10px] font-semibold tracking-[2px] text-[#6B6B6B] px-[18px] pb-2 uppercase">
              Configure
            </div>

            <button
              className={`w-full flex items-center gap-[11px] px-[18px] py-[10px] relative transition-colors text-[13px] ${
                activeTab === "settings"
                  ? "text-white font-medium bg-[rgba(229,9,20,0.06)]"
                  : "text-[#B3B3B3] hover:bg-[#1F1F1F] hover:text-white"
              }`}
              onClick={() => setActiveTab("settings")}
            >
              <Settings className="w-4 h-4 opacity-50" />
              Preferences
              {activeTab === "settings" && (
                <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#E50914] rounded-r-[2px]" />
              )}
            </button>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 overflow-y-auto bg-[#141414] p-9 pb-[60px]">
          {loading ? (
            <div className="flex items-center justify-center h-64 text-[#808080] text-sm">Loading downloads…</div>
          ) : activeTab === "queue" && (
            <div className="space-y-6">
              {/* Page Header */}
              <div className="flex items-start justify-between mb-7">
                <div>
                  <h1 className="text-[28px] font-bold tracking-tight mb-2">My Downloads</h1>
                  <p className="text-[14px] text-[#B3B3B3]">
                    {stats?.totalItems ?? 0} items · {formatBytes(stats?.storageUsedBytes)} used
                  </p>
                </div>
                <div className="flex gap-2 flex-shrink-0">
                  <button
                    onClick={smartCleanup}
                    className="flex items-center gap-2 px-3 py-2 bg-[#1F1F1F] border border-[#2A2A2A] text-[#B3B3B3] text-xs font-medium rounded hover:bg-[#252525] hover:text-white transition-colors"
                  >
                    <Zap className="w-3 h-3" />
                    Smart Cleanup
                  </button>
                  <button
                    onClick={() => toast.info("Start downloads from any movie's detail page.")}
                    className="flex items-center gap-2 px-4 py-2 bg-[#E50914] text-white text-xs font-bold rounded hover:bg-[#f40612] transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    Add Download
                  </button>
                </div>
              </div>

              {/* Network Status */}
              <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-4 mb-6 flex items-center gap-4">
                <div className={`w-2 h-2 rounded-full ${isOnline ? "bg-green-500 animate-pulse" : "bg-red-500"}`}></div>
                <div className={`${isOnline ? "text-green-400" : "text-red-400"} font-medium text-[13px]`}>
                  {isOnline ? "Online" : "Offline"}
                </div>
                {totalSpeed > 0 && (
                  <div className="flex items-center gap-2">
                    <Wifi className="w-3 h-3 text-green-400" />
                    <span className="text-sm text-green-400 font-medium">{formatSpeed(totalSpeed)}</span>
                  </div>
                )}
                <div className="text-[13px] text-[#808080]">
                  {totalSpeed > 0
                    ? `Downloading at ${formatSpeed(totalSpeed)} aggregate`
                    : isOnline
                      ? "No active transfers"
                      : "Downloads paused while offline"}
                </div>
                <div className="ml-auto">
                  <span className="text-xs text-green-400 font-medium">{qualityLabel}</span>
                </div>
              </div>

              {/* Smart Banner — only when smart automation actually queued items */}
              {showSmartBanner && (
                <div className="bg-[#1F1F1F] border-l-4 border-[#E50914] rounded-lg p-4 mb-6 flex items-center justify-between animate-slideIn">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-[#E50914]/20 flex items-center justify-center flex-shrink-0">
                      <Download className="w-4 h-4 text-[#E50914]" />
                    </div>
                    <div>
                      <div className="text-[13px] font-medium">Smart Downloads Active</div>
                      <div className="text-[12px] text-[#808080]">
                        {smartQueuedCount} item{smartQueuedCount === 1 ? "" : "s"} queued automatically by Smart Downloads
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => setSmartBannerDismissed(true)}
                    className="bg-[#252525] border border-[#2A2A2A] text-[#B3B3B3] text-xs px-3 py-2 rounded hover:bg-[#333] hover:text-white transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Stats */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold mb-2">{stats?.downloading ?? 0}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Downloading</div>
                </div>
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold mb-2">{stats?.queued ?? 0}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Queued</div>
                </div>
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold text-green-400 mb-2">{stats?.completed ?? 0}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Completed</div>
                </div>
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold mb-2">{formatBytes(stats?.storageUsedBytes)}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Storage Used</div>
                </div>
              </div>

              {/* Active Downloads */}
              <div className="space-y-4">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-[14px] font-semibold">Active Downloads</h2>
                  <div className="flex gap-3">
                    <button onClick={pauseAll} className="text-[#808080] text-xs hover:text-white transition-colors">Pause All</button>
                    <button onClick={resumeAll} className="text-[#808080] text-xs hover:text-white transition-colors">Resume All</button>
                  </div>
                </div>

                {activeDownloads.length === 0 && failedDownloads.length === 0 ? (
                  <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-10 text-center">
                    <Download className="w-8 h-8 text-[#444] mx-auto mb-3" />
                    <p className="text-[14px] text-[#B3B3B3]">No active downloads</p>
                    <p className="text-[12px] text-[#808080] mt-1">Open any movie and click the Download button to start.</p>
                  </div>
                ) : (
                  <>
                    {activeDownloads.map((download, idx) => {
                      const cs = cardStatus(download.status);
                      const hasTotal = download.expectedBytes != null && download.expectedBytes > 0;
                      return (
                        <div key={download.id} className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg overflow-hidden transition-all hover:border-[#444]">
                          <div className="flex items-center gap-4 p-5">
                            <div className="w-16 h-20 rounded-lg bg-[#252525] overflow-hidden flex-shrink-0 relative">
                              {download.posterUrl ? (
                                <Image src={download.posterUrl} alt={download.title} fill unoptimized className="object-cover" />
                              ) : (
                                <div className="absolute inset-0 flex items-center justify-center text-lg font-bold text-white">
                                  {(download.title[0] || "?").toUpperCase()}
                                </div>
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="mb-2">
                                <h3 className="font-medium text-white truncate">{download.title}</h3>
                                <p className="text-[13px] text-[#808080] truncate">
                                  {download.subtitle ||
                                    (download.contentType === "episode"
                                      ? `S${download.seasonNumber} · Episode ${download.episodeNumber}${download.episodeTitle ? ` — ${download.episodeTitle}` : ""}`
                                      : download.contentType === "series"
                                        ? "Series"
                                        : "Movie")}
                                </p>
                              </div>
                              <div className="flex gap-2 mb-3 flex-wrap">
                                <QualityBadge red>{download.quality || "Auto"}</QualityBadge>
                                <QualityBadge>{hasTotal ? formatBytes(download.expectedBytes) : formatBytes(download.downloadedBytes)}</QualityBadge>
                                <QualityBadge red>
                                  <span className={cs === "downloading" ? "animate-pulse" : ""}>● {statusLabel(download.status)}</span>
                                </QualityBadge>
                                {download.errorMessage && cs === "failed" && (
                                  <QualityBadge><AlertCircle className="w-3 h-3 inline mr-1" />{download.errorMessage.slice(0, 60)}</QualityBadge>
                                )}
                              </div>

                              {/* Progress Bar — real bytes */}
                              <div className="mb-2">
                                <div className="h-1 bg-[#252525] rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${
                                      cs === "paused" ? "bg-amber-500" : cs === "failed" ? "bg-red-500" : "bg-[#E50914]"
                                    }`}
                                    style={{
                                      width: hasTotal
                                        ? `${Math.min(100, download.progress)}%`
                                        : download.downloadedBytes > 0
                                          ? "100%"
                                          : "0%",
                                    }}
                                  >
                                    {cs === "downloading" && (
                                      <div className="h-full rounded-full bg-[#E50914] animate-shimmer relative">
                                        <div className="absolute right-0 top-0 bottom-0 w-5 h-full bg-white/30 rounded-full"></div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <div className="flex justify-between items-center text-xs mt-1">
                                  <span className="text-white font-medium">
                                    {hasTotal
                                      ? `${Math.floor(download.progress)}%`
                                      : download.downloadedBytes > 0
                                        ? formatBytes(download.downloadedBytes)
                                        : "0 B"}
                                    {hasTotal && ` · ${formatBytes(download.downloadedBytes)} / ${formatBytes(download.expectedBytes)}`}
                                  </span>
                                  <span className="text-[#808080]">{formatSpeed(download.speedBps)}</span>
                                  <span className="text-[#808080]">{formatEta(download.etaSeconds)}</span>
                                </div>
                              </div>
                            </div>

                            {/* Controls */}
                            <div className="flex gap-2 flex-shrink-0">
                              {cs === "downloading" && (
                                <button
                                  onClick={() => control(download.id, "pause")}
                                  disabled={busyIds.has(download.id)}
                                  title="Pause"
                                  className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                                >
                                  <Pause className="w-3 h-3 text-[#808080]" />
                                </button>
                              )}
                              {(cs === "paused" || cs === "queued") && (
                                <button
                                  onClick={() => control(download.id, "resume")}
                                  disabled={busyIds.has(download.id)}
                                  title={cs === "paused" ? "Resume" : "Start"}
                                  className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                                >
                                  <Play className="w-3 h-3 text-[#808080]" />
                                </button>
                              )}
                              {cs === "failed" && (
                                <button
                                  onClick={() => control(download.id, "retry")}
                                  disabled={busyIds.has(download.id)}
                                  title="Retry"
                                  className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                                >
                                  <RotateCcw className="w-3 h-3 text-[#808080]" />
                                </button>
                              )}
                              <button
                                onClick={() => control(download.id, "cancel")}
                                disabled={busyIds.has(download.id)}
                                title="Cancel"
                                className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                              >
                                <X className="w-3 h-3 text-[#808080]" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {failedDownloads.map((download) => (
                      <div key={download.id} className="bg-[#1F1F1F] border border-red-900/40 rounded-lg overflow-hidden">
                        <div className="flex items-center gap-4 p-5">
                          <div className="w-16 h-20 rounded-lg bg-[#252525] overflow-hidden flex-shrink-0 relative">
                            {download.posterUrl ? (
                              <Image src={download.posterUrl} alt={download.title} fill unoptimized className="object-cover opacity-50" />
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center text-lg font-bold text-white">
                                {(download.title[0] || "?").toUpperCase()}
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-medium text-white truncate">{download.title}</h3>
                            <p className="text-[13px] text-[#808080] truncate">
                              {statusLabel(download.status)}{download.errorMessage ? ` — ${download.errorMessage}` : ""}
                            </p>
                            <p className="text-[11px] text-[#6B6B6B] mt-1">
                              {formatBytes(download.downloadedBytes)} downloaded
                            </p>
                          </div>
                          <div className="flex gap-2 flex-shrink-0">
                            <button
                              onClick={() => control(download.id, "retry")}
                              disabled={busyIds.has(download.id)}
                              title="Retry"
                              className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                            >
                              <RotateCcw className="w-3 h-3 text-[#808080]" />
                            </button>
                            <button
                              onClick={() => removeDownload(download.id)}
                              disabled={busyIds.has(download.id)}
                              title="Delete"
                              className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                            >
                              <Trash2 className="w-3 h-3 text-[#808080]" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>

              {/* Completed */}
              <div className="space-y-4">
                <div className="flex items-start justify-between mb-4">
                  <h2 className="text-[14px] font-semibold">
                    Completed <span className="text-[#808080] font-normal text-[13px]">{completedDownloads.length} title{completedDownloads.length === 1 ? "" : "s"}</span>
                  </h2>
                </div>

                {completedDownloads.length === 0 ? (
                  <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-8 text-center text-[13px] text-[#808080]">
                    No completed downloads yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {completedDownloads.map((download) => (
                      <div key={download.id} className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg overflow-hidden hover:border-[#444] transition-colors">
                        <div className="flex items-center gap-4 p-5">
                          <div className="w-16 h-20 rounded-lg bg-[#252525] overflow-hidden flex-shrink-0 relative">
                            {download.posterUrl ? (
                              <Image src={download.posterUrl} alt={download.title} fill unoptimized className="object-cover" />
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center text-lg font-bold text-white">
                                {(download.title[0] || "?").toUpperCase()}
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="mb-2">
                              <h3 className="font-medium text-white truncate">{download.title}</h3>
                              <p className="text-[13px] text-[#808080] truncate">
                                {download.subtitle ||
                                  (download.contentType === "episode"
                                    ? `S${download.seasonNumber} · Episode ${download.episodeNumber}`
                                    : download.contentType === "series" ? "Series" : "Movie")}
                              </p>
                            </div>
                            <div className="flex gap-2 mb-3 flex-wrap">
                              <QualityBadge red>{download.quality || "Auto"}</QualityBadge>
                              <QualityBadge>{formatBytes(download.fileSizeBytes)}</QualityBadge>
                              <span className="px-2 py-1 bg-green-500/10 text-green-400 text-[10px] font-bold rounded">✓ Available Offline</span>
                            </div>
                            <div className="text-[11px] text-[#6B6B6B] mt-1">
                              Downloaded {formatDate(download.completedAt)}
                            </div>
                          </div>
                        </div>
                        <div className="flex gap-2 px-5 pb-4">
                          <button
                            onClick={() => router.push(`/downloads/${download.id}/play`)}
                            title="Play offline"
                            className="w-7 h-7 rounded-full bg-green-500/10 border border-green-500/20 flex items-center justify-center hover:bg-green-500/20 transition-colors"
                          >
                            <Play className="w-3 h-3 text-green-400" />
                          </button>
                          <button
                            onClick={() => window.open(`/api/downloads/${download.id}/file`, "_blank")}
                            title="Open file"
                            className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors"
                          >
                            <Download className="w-3 h-3 text-[#808080]" />
                          </button>
                          <button
                            onClick={() => removeDownload(download.id)}
                            disabled={busyIds.has(download.id)}
                            title="Delete"
                            className="w-7 h-7 rounded-full bg-[#252525] border border-[#2A2A2A] flex items-center justify-center hover:bg-[#333] hover:border-[#444] transition-colors disabled:opacity-40"
                          >
                            <Trash2 className="w-3 h-3 text-[#808080]" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "recommendations" && (
            <div className="space-y-6">
              {/* Page Header */}
              <div className="flex items-start justify-between mb-7">
                <div>
                  <h1 className="text-[28px] font-bold tracking-tight mb-2">Smart Picks</h1>
                  <p className="text-[14px] text-[#B3B3B3]">Recommendations based on your watch history</p>
                </div>
              </div>

              {recLoading ? (
                <div className="text-[#808080] text-sm py-12 text-center">Loading recommendations…</div>
              ) : recommendations.length === 0 ? (
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-10 text-center">
                  <Zap className="w-8 h-8 text-[#444] mx-auto mb-3" />
                  <p className="text-[14px] text-[#B3B3B3]">No recommendations yet</p>
                  <p className="text-[12px] text-[#808080] mt-1">Watch some titles and picks will appear here.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {recommendations.slice(0, 8).map((pick) => {
                    const poster = pick.posterUrl || (pick.poster_path ? `https://image.tmdb.org/t/p/w500${pick.poster_path}` : "");
                    const title = pick.title || pick.name || "Untitled";
                    return (
                      <div key={pick._id} className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg overflow-hidden hover:border-[#444] transition-all hover:scale-105">
                        <div className="relative">
                          <div className="w-full aspect-[2/3] rounded-lg bg-[#252525] overflow-hidden">
                            {poster ? (
                              <Image src={poster} alt={title} fill unoptimized className="object-cover" />
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center text-white font-bold">
                                {(title[0] || "?").toUpperCase()}
                              </div>
                            )}
                          </div>
                          <button
                            onClick={() => startRecommendationDownload(pick)}
                            className="absolute bottom-2 left-2 right-2 bg-[#E50914] text-white text-xs font-bold px-3 py-2 rounded hover:bg-[#f40612] transition-colors"
                          >
                            Download
                          </button>
                        </div>
                        <div className="p-4">
                          <h3 className="font-medium text-white mb-1 truncate">{title}</h3>
                          <p className="text-[13px] text-[#808080]">
                            {pick.genres?.slice(0, 2).join(" · ") || (pick.first_air_date ? "Series" : "Movie")}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "travel" && (
            <div className="space-y-6">
              <div className="flex items-start justify-between mb-7">
                <div>
                  <h1 className="text-[28px] font-bold tracking-tight mb-2">Travel Mode</h1>
                  <p className="text-[14px] text-[#B3B3B3]">Your offline library, ready for travel</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-5">
                  <h3 className="text-[14px] font-semibold mb-4">Offline Library</h3>
                  {completedDownloads.length === 0 ? (
                    <div className="text-center py-8 text-[#808080] text-[13px]">
                      No completed downloads yet.<br />
                      <span className="block mt-2">Download movies from their detail pages to build your travel library.</span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {completedDownloads.map((d) => (
                        <div key={d.id} className="flex items-center gap-3 p-3 bg-[#252525] rounded">
                          <div className="w-10 h-14 rounded bg-[#1a1a1a] overflow-hidden relative flex-shrink-0">
                            {d.posterUrl && <Image src={d.posterUrl} alt={d.title} fill unoptimized className="object-cover" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] text-white truncate">{d.title}</div>
                            <div className="text-[11px] text-[#808080]">{formatBytes(d.fileSizeBytes)}</div>
                          </div>
                          <Check className="w-4 h-4 text-green-400 flex-shrink-0" />
                        </div>
                      ))}
                      <div className="text-center text-[13px] text-[#808080] mt-4 pt-3 border-t border-[#2A2A2A]">
                        Total: {formatBytes(completedDownloads.reduce((s, d) => s + (d.fileSizeBytes || 0), 0))} · {completedDownloads.length} title{completedDownloads.length === 1 ? "" : "s"}
                      </div>
                    </div>
                  )}
                </div>

                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-5">
                  <h3 className="text-[14px] font-semibold mb-4">Travel Mode Settings</h3>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between py-[13px] border-b border-[#2A2A2A]">
                      <div>
                        <div className="text-[13.5px] text-white">Travel Mode Auto-Detect</div>
                        <div className="text-[12px] text-[#808080] mt-[3px]">Prepare offline library automatically before trips</div>
                      </div>
                      <Toggle
                        on={!!prefs?.travelModeAutoDetect}
                        onClick={() => savePrefs({ travelModeAutoDetect: !prefs?.travelModeAutoDetect })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-[13px]">
                      <div>
                        <div className="text-[13.5px] text-white">Download Recommendations</div>
                        <div className="text-[12px] text-[#808080] mt-[3px]">Suggest downloads based on your watch patterns</div>
                      </div>
                      <Toggle
                        on={!!prefs?.downloadRecommendations}
                        onClick={() => savePrefs({ downloadRecommendations: !prefs?.downloadRecommendations })}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "storage" && (
            <div className="space-y-6">
              {/* Storage Header */}
              <div className="flex items-start justify-between mb-7">
                <div>
                  <h1 className="text-[28px] font-bold tracking-tight mb-2">Storage</h1>
                  <p className="text-[14px] text-[#B3B3B3]">Server storage used by your MovieFlix downloads</p>
                </div>
                <div className="flex gap-2 flex-shrink-0">
                  <button
                    onClick={smartCleanup}
                    className="flex items-center gap-2 px-3 py-2 bg-[#1F1F1F] border border-[#2A2A2A] text-[#B3B3B3] text-xs font-medium rounded hover:bg-[#252525] hover:text-white transition-colors"
                  >
                    <Zap className="w-3 h-3" />
                    Smart Cleanup
                  </button>
                </div>
              </div>

              {/* Storage Card */}
              <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-5 mb-6">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-[10px] font-semibold tracking-[1.5px] text-[#6B6B6B] uppercase">Total Storage Usage</div>
                  <div className="text-lg font-bold">
                    {storageUsedGB.toFixed(2)} GB <span className="font-normal text-[#808080]">/ {quotaGB.toFixed(0)} GB</span>
                  </div>
                </div>
                <div className="h-2 bg-[#333] rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-[#E50914] rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, (storageUsedGB / Math.max(quotaGB, 0.001)) * 100)}%` }}
                  ></div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  {(["movie", "series", "episode"] as const).map((ct, i) => {
                    const row = stats?.breakdown?.find((b) => b.contentType === ct);
                    const colors = ["bg-[#E50914]", "bg-blue-500", "bg-green-500"];
                    const labels: Record<string, string> = { movie: "Movies", series: "Series", episode: "Episodes" };
                    return (
                      <div key={ct} className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full ${colors[i]}`}></div>
                        <span className="text-[13px] text-[#B3B3B3]">
                          {labels[ct]} — {formatBytes(row?.bytes)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Stats */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold mb-2">{formatBytes(stats?.storageUsedBytes)}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Used</div>
                </div>
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold text-green-400 mb-2">{formatBytes(Math.max(0, quotaBytes - (stats?.storageUsedBytes || 0)))}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Available</div>
                </div>
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold mb-2">{stats?.totalItems ?? 0}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Total Downloads</div>
                </div>
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-4">
                  <div className="text-lg font-bold mb-2">{stats?.completed ?? 0}</div>
                  <div className="text-[10px] text-[#6B6B6B] uppercase tracking-[1.5px] font-semibold">Completed</div>
                </div>
              </div>

              {/* Storage Settings */}
              <div className="space-y-6">
                <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg p-5">
                  <div className="text-[14px] font-semibold pb-[14px] border-b border-[#2A2A2A] mb-[18px]">Storage Settings</div>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between py-[13px] border-b border-[#2A2A2A]">
                      <div>
                        <div className="text-[13.5px] text-white">Auto-delete watched downloads</div>
                        <div className="text-[12px] text-[#808080] mt-[3px]">Remove episodes you've already watched to free up space</div>
                      </div>
                      <Toggle
                        on={!!prefs?.autoDeleteWatched}
                        onClick={() => savePrefs({ autoDeleteWatched: !prefs?.autoDeleteWatched })}
                      />
                    </div>

                    <div className="flex items-center justify-between py-[13px] border-b border-[#2A2A2A]">
                      <div>
                        <div className="text-[13.5px] text-white">Smart Cleanup</div>
                        <div className="text-[12px] text-[#808080] mt-[3px]">Auto-remove expired and failed downloads</div>
                      </div>
                      <Toggle
                        on={!!prefs?.smartCleanup}
                        onClick={() => savePrefs({ smartCleanup: !prefs?.smartCleanup })}
                      />
                    </div>

                    <div className="flex items-center justify-between py-[13px] border-b border-[#2A2A2A]">
                      <div>
                        <div className="text-[13.5px] text-white">Download only on Wi-Fi</div>
                        <div className="text-[12px] text-[#808080] mt-[3px]">Queue downloads until a secure connection is available</div>
                      </div>
                      <Toggle
                        on={!!prefs?.wifiOnly}
                        onClick={() => savePrefs({ wifiOnly: !prefs?.wifiOnly })}
                      />
                    </div>

                    <div className="flex items-center justify-between py-[13px]">
                      <div>
                        <div className="text-[13.5px] text-white">Smart Downloads</div>
                        <div className="text-[12px] text-[#808080] mt-[3px]">Automatically queue the next episode after you finish watching</div>
                      </div>
                      <Toggle
                        on={!!prefs?.smartDownloads}
                        onClick={() => savePrefs({ smartDownloads: !prefs?.smartDownloads })}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "settings" && (
            <div className="space-y-6">
              {/* Settings Header */}
              <div className="flex items-start justify-between mb-7">
                <div>
                  <h1 className="text-[28px] font-bold tracking-tight mb-2">Download Preferences</h1>
                  <p className="text-[14px] text-[#B3B3B3]">Control how MovieFlix manages your offline library</p>
                </div>
              </div>

              {/* Network & Quality */}
              <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-[22px] mb-6">
                <div className="text-[14px] font-semibold pb-[14px] border-b border-[#2A2A2A] mb-[18px]">Network & Quality</div>
                <div className="space-y-4">
                  <div className="mb-4">
                    <label className="text-[10px] font-semibold tracking-[1.5px] text-[#6B6B6B] uppercase mb-[10px] block">Download Quality</label>
                    <div className="flex gap-2 mb-3 flex-wrap">
                      {["Auto", "Ultra HD 4K", "HD 1080p", "HD 720p", "SD 480p"].map((quality) => (
                        <button
                          key={quality}
                          onClick={() => savePrefs({ quality })}
                          className={`px-4 py-2 rounded-[4px] text-[12.5px] font-['DM_Sans'] cursor-pointer transition-all ${
                            (prefs?.quality || "Auto") === quality
                              ? 'bg-[#E50914] border-[#E50914] text-white'
                              : 'bg-[#252525] border border-[#2A2A2A] text-[#B3B3B3] hover:border-[#555] hover:text-white'
                          }`}
                        >
                          {quality}
                        </button>
                      ))}
                    </div>
                    <div className="text-[11.5px] text-[#6B6B6B]">Quality is applied when a source exposes multiple renditions</div>
                  </div>
                </div>
              </div>

              {/* Smart Automation */}
              <div className="bg-[#1F1F1F] border border-[#2A2A2A] rounded-[6px] p-[22px]">
                <div className="text-[14px] font-semibold pb-[14px] border-b border-[#2A2A2A] mb-[18px]">Smart Automation</div>
                <div className="space-y-4">
                  <div className="flex items-center justify-between py-[13px] border-b border-[#2A2A2A]">
                    <div>
                      <div className="text-[13.5px] text-white">Travel Mode Auto-Detect</div>
                      <div className="text-[12px] text-[#808080] mt-[3px]">Prepare offline library automatically before calendar trips</div>
                    </div>
                    <Toggle
                      on={!!prefs?.travelModeAutoDetect}
                      onClick={() => savePrefs({ travelModeAutoDetect: !prefs?.travelModeAutoDetect })}
                    />
                  </div>

                  <div className="flex items-center justify-between py-[13px] border-b border-[#2A2A2A]">
                    <div>
                      <div className="text-[13.5px] text-white">Smart Cleanup</div>
                      <div className="text-[12px] text-[#808080] mt-[3px]">Auto-remove expired and failed downloads</div>
                    </div>
                    <Toggle
                      on={!!prefs?.smartCleanup}
                      onClick={() => savePrefs({ smartCleanup: !prefs?.smartCleanup })}
                    />
                  </div>

                  <div className="flex items-center justify-between py-[13px]">
                    <div>
                      <div className="text-[13.5px] text-white">Download Recommendations</div>
                      <div className="text-[12px] text-[#808080] mt-[3px]">Suggest downloads based on your watch patterns</div>
                    </div>
                    <Toggle
                      on={!!prefs?.downloadRecommendations}
                      onClick={() => savePrefs({ downloadRecommendations: !prefs?.downloadRecommendations })}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Custom Styles */}
      <style jsx>{`
        @keyframes slideIn {
          from { opacity: 0; transform: translateY(-8px); }
          to { opacity: 1; transform: translateY(0); }
        }

        @keyframes shimmer {
          0% { opacity: 0; }
          50% { opacity: 1; }
          100% { opacity: 0; }
        }

        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }

        .animate-slideIn {
          animation: slideIn 0.4s ease-out;
        }

        .animate-shimmer {
          animation: shimmer 1.5s infinite;
        }

        .animate-pulse {
          animation: pulse 2s infinite;
        }
      `}</style>
    </div>
  );
}
