"use client";

import { useState, useRef } from "react";
import { LogOut, Crown, Wifi, UserPlus, Settings, Copy, Gamepad2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import Image from "next/image";
import { RoomSettingsModal } from "./RoomSettingsModal";

// ─── Tooltip ────────────────────────────────────────────────────────────────
function Tooltip({ children, label, sub }: { children: React.ReactNode; label: string; sub?: string }) {
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = () => {
    timer.current = setTimeout(() => setVisible(true), 180);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setVisible(false);
  };

  return (
    <div className="relative flex items-center" onMouseEnter={show} onMouseLeave={hide}>
      {children}
      <AnimatePresence>
        {visible && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.96 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="pointer-events-none absolute top-full left-1/2 z-[200] mt-2.5 -translate-x-1/2"
          >
            <div className="relative flex flex-col items-center whitespace-nowrap rounded-xl border border-white/10 bg-zinc-900/95 px-3 py-2 shadow-2xl backdrop-blur-md">
              {/* Arrow */}
              <span className="absolute -top-[5px] left-1/2 -translate-x-1/2 h-2.5 w-2.5 rotate-45 rounded-sm border-l border-t border-white/10 bg-zinc-900" />
              <span className="text-[12px] font-semibold text-white leading-tight">{label}</span>
              {sub && <span className="mt-0.5 text-[10px] text-zinc-400 leading-tight">{sub}</span>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Divider ─────────────────────────────────────────────────────────────────
function Divider() {
  return <div className="h-6 w-px shrink-0 bg-white/8" />;
}

// ─── Avatar cluster ───────────────────────────────────────────────────────────
function AvatarCluster({
  participants,
  count,
}: {
  participants: Array<{ userId: string; userName: string; avatarUrl?: string; isHost: boolean }>;
  count: number;
}) {
  const visible = participants.slice(0, 3);
  const overflow = count - visible.length;

  return (
    <Tooltip
      label={`${count} watching`}
      sub={
        participants
          .slice(0, 5)
          .map((p) => p.userName)
          .join(", ") + (count > 5 ? ` +${count - 5} more` : "")
      }
    >
      <div className="flex items-center gap-2.5 cursor-default select-none">
        <div className="flex -space-x-2.5">
          {visible.map((p, i) => (
            <div
              key={p.userId}
              style={{ zIndex: 10 - i }}
              className="relative h-7 w-7 shrink-0 overflow-hidden rounded-full border-2 border-[#0A0A0A] bg-zinc-800"
            >
              {p.avatarUrl ? (
                <Image src={p.avatarUrl} alt={p.userName} fill unoptimized className="object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-[10px] font-bold text-white/80">
                  {p.userName.trim()[0]?.toUpperCase() ?? "?"}
                </span>
              )}
            </div>
          ))}
          {overflow > 0 && (
            <div className="relative z-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#0A0A0A] bg-zinc-700 text-[9px] font-bold text-white/70">
              +{overflow}
            </div>
          )}
        </div>
        <span className="text-[11px] font-semibold text-white/60">{count} watching</span>
      </div>
    </Tooltip>
  );
}

// ─── Connection quality ────────────────────────────────────────────────────────
function ConnectionQuality({ ms }: { ms: number | null }) {
  const quality =
    ms === null ? "unknown" : ms < 100 ? "excellent" : ms < 250 ? "good" : ms < 500 ? "fair" : "poor";

  const bars = [
    { h: "h-2", active: quality !== "unknown" },
    { h: "h-3", active: quality === "excellent" || quality === "good" },
    { h: "h-4", active: quality === "excellent" },
  ];

  const color =
    quality === "excellent" ? "bg-emerald-400" :
    quality === "good" ? "bg-lime-400" :
    quality === "fair" ? "bg-amber-400" :
    quality === "poor" ? "bg-red-400" :
    "bg-zinc-600";

  const label =
    quality === "excellent" ? "Excellent" :
    quality === "good" ? "Good" :
    quality === "fair" ? "Fair" :
    quality === "poor" ? "Poor" :
    "Connecting";

  return (
    <Tooltip
      label={`Connection: ${label}`}
      sub={ms !== null ? `${ms}ms latency` : "Measuring latency…"}
    >
      <div className="flex flex-col items-center gap-1 cursor-default select-none">
        <div className="flex items-end gap-[3px]">
          {bars.map((b, i) => (
            <div
              key={i}
              className={`w-1.5 rounded-sm transition-colors duration-300 ${b.h} ${b.active ? color : "bg-white/15"}`}
            />
          ))}
        </div>
        <span className={`text-[9px] font-bold uppercase tracking-wider ${
          quality === "excellent" ? "text-emerald-400" :
          quality === "good" ? "text-lime-400" :
          quality === "fair" ? "text-amber-400" :
          quality === "poor" ? "text-red-400" :
          "text-zinc-500"
        }`}>{label}</span>
      </div>
    </Tooltip>
  );
}

// ─── Props ────────────────────────────────────────────────────────────────────
interface WatchPartyHeaderProps {
  title: string;
  poster?: string;
  participants: Array<{
    userId: string;
    userName: string;
    avatarUrl?: string;
    isHost: boolean;
  }>;
  participantsCount: number;
  isConnected: boolean;
  roomApiResponseMs: number | null;
  onLeave: () => void;
  onInvite: () => void;
  roomCode: string;
  isHost?: boolean;
  delegatedControllerId?: string | null;
  delegatedControllerName?: string | null;
  hostName?: string;
}

// ─── Header ───────────────────────────────────────────────────────────────────
export const WatchPartyHeader = ({
  title,
  poster,
  participants,
  participantsCount,
  isConnected,
  roomApiResponseMs,
  onLeave,
  onInvite,
  roomCode,
  isHost = false,
  delegatedControllerId,
  delegatedControllerName,
  hostName,
}: WatchPartyHeaderProps) => {
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const controllerName = delegatedControllerId
    ? (delegatedControllerName ?? "Delegated")
    : (hostName ?? "Host");
  const controllerLabel = delegatedControllerId ? "Delegated controller" : "Host";

  const handleCopyRoomCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <>
      <header className="relative z-[100] flex w-full shrink-0 items-center gap-4 border-b border-white/5 bg-[#0A0A0A]/95 px-3 py-2 backdrop-blur-sm sm:gap-5 sm:px-6 lg:h-[68px] lg:px-8 lg:py-0">

        {/* ── 1. Movie poster + title + room code ── */}
        <div className="flex min-w-0 items-center gap-3 shrink-0">
          <div className="relative hidden h-11 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-zinc-900 shadow-lg sm:block">
            {poster ? (
              <Image src={poster} alt="" fill unoptimized className="object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[8px] font-bold text-zinc-600 uppercase tracking-widest">
                No<br/>Art
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <Tooltip label={title} sub="Now watching">
              <h1 className="max-w-[140px] cursor-default truncate text-sm font-bold text-white sm:max-w-[200px]">
                {title}
              </h1>
            </Tooltip>
            <Tooltip label="Room code" sub="Click to copy">
              <button
                type="button"
                onClick={handleCopyRoomCode}
                className="flex items-center gap-1.5 group"
              >
                <span className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">ROOM</span>
                <span className="text-[11px] font-black text-white/80 tracking-wider group-hover:text-white transition-colors">
                  {roomCode}
                </span>
                <motion.span
                  key={copied ? "check" : "copy"}
                  initial={{ scale: 0.7, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.15 }}
                >
                  {copied ? (
                    <span className="text-[9px] font-bold text-emerald-400">✓</span>
                  ) : (
                    <Copy size={10} className="text-zinc-600 group-hover:text-zinc-300 transition-colors" />
                  )}
                </motion.span>
              </button>
            </Tooltip>
          </div>
        </div>

        <Divider />

        {/* ── 2. Host / controller badge ── */}
        <Tooltip
          label={delegatedControllerId ? `${delegatedControllerName ?? "Member"} has playback control` : `${hostName ?? "Host"} controls playback`}
          sub={controllerLabel}
        >
          <div className="flex shrink-0 cursor-default flex-col items-center gap-0.5">
            <div className="flex items-center gap-1.5">
              {delegatedControllerId ? (
                <Gamepad2 size={14} className="text-emerald-400" />
              ) : (
                <Crown size={14} className="text-amber-400" />
              )}
              <span className={`text-xs font-black uppercase tracking-wider ${delegatedControllerId ? "text-emerald-400" : "text-amber-400"}`}>
                {delegatedControllerId ? delegatedControllerName ?? "CTRL" : "HOST"}
              </span>
            </div>
            <span className="text-[9px] font-medium text-zinc-500 leading-none">Controls playback</span>
          </div>
        </Tooltip>

        <Divider />

        {/* ── 3. LIVE + Watching together ── */}
        <Tooltip
          label={isConnected ? "Live sync active" : "Reconnecting…"}
          sub={isConnected ? "All participants are in sync" : "Trying to restore connection"}
        >
          <div className="flex shrink-0 cursor-default flex-col items-center gap-0.5">
            <div className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${isConnected ? "bg-emerald-400 shadow-[0_0_6px_#4ade80]" : "bg-zinc-500"} ${isConnected ? "animate-pulse" : ""}`} />
              <span className={`text-xs font-black uppercase tracking-wider ${isConnected ? "text-emerald-400" : "text-zinc-500"}`}>
                {isConnected ? "LIVE" : "OFFLINE"}
              </span>
            </div>
            <span className="text-[9px] font-medium text-zinc-500 leading-none">
              {isConnected ? "Watching together" : "No connection"}
            </span>
          </div>
        </Tooltip>

        <Divider />

        {/* ── 4. Participant avatars + count ── */}
        <div className="shrink-0">
          <AvatarCluster participants={participants} count={participantsCount || participants.length} />
        </div>

        {/* Spacer */}
        <div className="flex-1" />

        {/* ── Right-side action buttons ── */}
        <div className="flex items-center gap-5 shrink-0">

          {/* ── 5a. Settings ── */}
          <Tooltip label="Room settings" sub="Manage room preferences">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => setSettingsOpen(true)}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                settingsOpen
                  ? "bg-pink-500/20 text-pink-400 ring-1 ring-pink-500/30"
                  : "bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Settings size={17} />
            </motion.button>
          </Tooltip>

          {/* ── 5b. Invite participants ── */}
          <Tooltip label="Invite people" sub="Copy invite link to clipboard">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={onInvite}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <UserPlus size={17} />
            </motion.button>
          </Tooltip>

          {/* ── 6. Connection quality ── */}
          <div className="hidden shrink-0 sm:flex items-center justify-center h-9 w-9 rounded-xl bg-white/5">
            <ConnectionQuality ms={isConnected ? roomApiResponseMs : null} />
          </div>

          {/* ── 7. Leave party ── */}
          <Tooltip label="Leave party" sub="Exit this watch party room">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => setShowLeaveConfirm(true)}
              className="flex h-9 shrink-0 items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 text-xs font-bold text-red-400 transition-all hover:border-red-500/60 hover:bg-red-500/20 hover:text-red-300"
            >
              <LogOut size={15} />
              <span className="hidden sm:inline">Leave</span>
            </motion.button>
          </Tooltip>

        </div>
      </header>

      {/* ── Room Settings Modal ── */}
      <RoomSettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        roomId={roomCode}
        isHost={isHost}
        onEndParty={onLeave}
      />

      {/* ── Leave confirmation modal ── */}
      <AnimatePresence>
        {showLeaveConfirm && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowLeaveConfirm(false)}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative w-full max-w-sm rounded-[28px] border border-white/10 bg-zinc-900 p-8 shadow-2xl"
            >
              <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/20 bg-red-500/10">
                <LogOut className="text-red-500" size={32} />
              </div>
              <h2 className="mb-2 text-center text-xl font-bold text-white">Leave Party?</h2>
              <p className="mb-8 text-center text-sm text-zinc-500">
                Are you sure you want to exit? You'll need an invite to rejoin.
              </p>
              <div className="flex gap-4">
                <button
                  onClick={() => setShowLeaveConfirm(false)}
                  className="flex-1 rounded-2xl bg-zinc-800 py-4 font-bold text-white transition-colors hover:bg-zinc-700"
                >
                  Cancel
                </button>
                <button
                  onClick={onLeave}
                  className="flex-1 rounded-2xl bg-red-600 py-4 font-bold text-white shadow-lg shadow-red-600/20 transition-colors hover:bg-red-500"
                >
                  Yes, Leave
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
