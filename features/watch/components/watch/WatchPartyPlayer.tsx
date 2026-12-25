"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "framer-motion";
import {
  Play, Pause, Volume2, VolumeX, Maximize2, Minimize2,
  Settings, PictureInPicture2, Loader2, RotateCcw, RotateCw,
  Gauge, Crown, Gamepad2, Lock,
} from "lucide-react";
import Image from "next/image";
import { toast } from "sonner";

const ReactPlayer = dynamic(() => import("react-player"), { ssr: false });

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface WatchPartyPlayerProps {
  watchParty: {
    _id: string;
    movieId: string;
    movieTitle: string;
    moviePoster: string;
    movieBackdrop?: string;
    videoUrl?: string;
    roomCode: string;
    hostId: string;
    participants: Array<{
      userId: string;
      userName: string;
      userImage: string;
    }>;
  } | null;
  userId: string;
  userName: string;
  roomApiResponseMs: number | null;
  onLeave: () => void;
  socketState: any;
  playbackState: any;
  reactions: unknown[];
  play: (t: number) => void;
  pause: (t: number) => void;
  seek: (t: number) => void;
  updateProgress: (t: number) => void;
  sendMessage: (m: string) => void;
  sendReaction: (r: string, name: string, time: number) => void;
  setStatus: (s: string) => void;
}

const ReactionPhysics = ({ reaction, onComplete }: { reaction: any; onComplete: (id: string) => void }) => {
  const [randomX] = useState(() => Math.random() * 100 - 50);
  const [randomDuration] = useState(() => 3 + Math.random() * 2);

  return (
    <motion.div
      initial={{ y: 0, x: "50%", opacity: 0, scale: 0.5 }}
      animate={{
        y: -500 - Math.random() * 200,
        x: `calc(50% + ${randomX}px)`,
        opacity: [0, 1, 1, 0],
        scale: [0.5, 1.5, 1, 0.8],
        rotate: randomX / 2,
      }}
      transition={{ duration: randomDuration, ease: "easeOut" }}
      onAnimationComplete={() => onComplete(reaction.id)}
      className="absolute bottom-20 left-0 right-0 pointer-events-none flex justify-center z-50"
    >
      <span className="text-4xl">{reaction.type}</span>
    </motion.div>
  );
};

export const WatchPartyPlayer = ({
  watchParty,
  userId,
  userName,
  roomApiResponseMs,
  onLeave,
  socketState,
  playbackState,
  reactions,
  play,
  pause,
  seek,
  updateProgress,
  sendMessage,
  sendReaction,
  setStatus,
}: WatchPartyPlayerProps) => {
  const [showUI, setShowUI] = useState(true);
  const [currentVolume, setCurrentVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [localReactions, setLocalReactions] = useState<any[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [showSettings, setShowSettings] = useState(false);
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const uiTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playerRef = useRef<any>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  const isHost = socketState?.isHost ?? false;
  const delegatedControllerId = socketState?.delegatedControllerId ?? null;
  const isDelegatedController = delegatedControllerId === userId;
  const canControlPlayback = isHost || isDelegatedController;
  const controllerName = isHost ? "Host" : delegatedControllerId ? "Delegated" : null;

  // 1. Local time updates
  useEffect(() => {
    if (!playerRef.current || !isReady) return;
    const interval = setInterval(() => {
      const time = playerRef.current.getCurrentTime();
      setCurrentTime(time);
      setDuration(playerRef.current.getDuration());

      // Buffered progress
      try {
        const bufferedTime = playerRef.current?.getInternalPlayer()?.buffered;
        if (bufferedTime?.length > 0) {
          setBuffered(bufferedTime.end(bufferedTime.length - 1));
        }
      } catch {
        // ignore buffered errors
      }

      // If host/controller and playing, broadcast progress
      if (canControlPlayback && playbackState.isPlaying) {
        updateProgress(time);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isReady, canControlPlayback, playbackState.isPlaying, updateProgress]);

  // 2. Sync non-controllers to host playback state
  useEffect(() => {
    if (!playerRef.current || !isReady || canControlPlayback) return;

    const localTime = playerRef.current.getCurrentTime();
    const timeSinceLastSync = playbackState.lastSyncTimestamp
      ? (Date.now() - playbackState.lastSyncTimestamp) / 1000
      : 0;
    const serverCalculatedTime = playbackState.isPlaying
      ? playbackState.currentTime + timeSinceLastSync
      : playbackState.currentTime;

    if (Math.abs(localTime - serverCalculatedTime) > 2) {
      playerRef.current.seekTo(serverCalculatedTime, "seconds");
    }
  }, [playbackState.currentTime, playbackState.isPlaying, playbackState.lastSyncTimestamp, isReady, canControlPlayback]);

  // 3. Reaction handling
  useEffect(() => {
    if (reactions?.length > 0) {
      const newReaction = reactions[reactions.length - 1];
      setLocalReactions((prev) => [...prev, newReaction]);
    }
  }, [reactions]);

  const removeReaction = useCallback((id: string) => {
    setLocalReactions((prev) => prev.filter((r) => r.id !== id));
  }, []);

  // 4. Auto-hide controls
  const resetUITimer = useCallback(() => {
    setShowUI(true);
    if (uiTimeout.current) clearTimeout(uiTimeout.current);
    uiTimeout.current = setTimeout(() => {
      if (!showSettings) setShowUI(false);
    }, 4000);
  }, [showSettings]);

  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", syncFullscreen);
    syncFullscreen();
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    const handleMouseMove = () => resetUITimer();
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      if (uiTimeout.current) clearTimeout(uiTimeout.current);
    };
  }, [resetUITimer]);

  // 5. Playback controls (host/controller only)
  const handleTogglePlay = () => {
    if (!canControlPlayback) {
      toast.error("Playback is controlled by the host");
      return;
    }
    const t = playerRef.current?.getCurrentTime() || 0;
    if (playbackState.isPlaying) pause(t);
    else play(t);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canControlPlayback) {
      toast.error("Only the host can seek");
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percentage = x / rect.width;
    const targetTime = percentage * duration;
    playerRef.current?.seekTo(targetTime, "seconds");
    seek(targetTime);
  };

  const handleSkip = (seconds: number) => {
    if (!canControlPlayback) {
      toast.error("Only the host can seek");
      return;
    }
    const t = Math.max(0, Math.min((playerRef.current?.getCurrentTime() || 0) + seconds, duration));
    playerRef.current?.seekTo(t, "seconds");
    seek(t);
  };

  const handleVolumeChange = (v: number) => {
    setCurrentVolume(v);
    setIsMuted(v === 0);
  };

  const handlePlaybackRateChange = (rate: number) => {
    setPlaybackRateState(rate);
    setShowSettings(false);
    try {
      const internal = playerRef.current?.getInternalPlayer();
      if (internal?.setPlaybackRate) internal.setPlaybackRate(rate);
    } catch {
      // ignore
    }
  };

  const handleFullscreen = () => {
    const container = playerRef.current?.wrapper?.parentElement;
    if (container) {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        container.requestFullscreen();
      }
    }
  };

  const handlePiP = async () => {
    try {
      const video = playerRef.current?.getInternalPlayer();
      if (video?.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch {
      toast.error("Picture-in-Picture not available");
    }
  };

  const formatTime = (seconds: number) => {
    if (!Number.isFinite(seconds)) return "0:00";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const handleProgressHover = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const pct = x / rect.width;
    setHoverTime(pct * duration);
  };

  const handleProgressLeave = () => setHoverTime(null);

  const handleProgressDragStart = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canControlPlayback) return;
    setIsDragging(true);
    handleSeek(e);
  };

  const handleProgressDragMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    handleProgressHover(e);
    handleSeek(e);
  };

  const handleProgressDragEnd = () => {
    setIsDragging(false);
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (buffered / duration) * 100 : 0;
  const hoverPercent = duration > 0 && hoverTime !== null ? (hoverTime / duration) * 100 : 0;

  return (
    <div
      className="relative w-full h-full bg-black group/player overflow-hidden"
      onMouseMove={resetUITimer}
      onClick={() => setShowUI(true)}
    >
      {/* Video Layer */}
      {watchParty?.videoUrl ? (
        <div className="absolute inset-0 z-0 scale-[1.01]">
          <ReactPlayer
            ref={playerRef}
            url={watchParty.videoUrl}
            width="100%"
            height="100%"
            playing={playbackState.isPlaying}
            volume={currentVolume}
            muted={isMuted}
            onReady={() => setIsReady(true)}
            onBuffer={() => setStatus("buffering")}
            onBufferEnd={() => setStatus("watching")}
            playbackRate={playbackRate}
            config={{
              youtube: { playerVars: { controls: 0, modestbranding: 1, rel: 0, disablekb: 1 } },
            }}
          />
        </div>
      ) : (
        <div className="absolute inset-0 z-0 flex items-center justify-center overflow-hidden bg-zinc-950">
          {(watchParty?.movieBackdrop || watchParty?.moviePoster) && (
            <Image
              src={watchParty.movieBackdrop || watchParty.moviePoster}
              alt={watchParty.movieTitle}
              fill
              unoptimized
              className="object-cover opacity-45"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-black/20" />
          <div className="relative z-10 max-w-md px-6 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-red-400">Playback unavailable</p>
            <h2 className="mt-3 text-2xl font-semibold text-white">{watchParty?.movieTitle || "Movie details unavailable"}</h2>
            <p className="mt-2 text-sm leading-relaxed text-white/70">
              No video source is configured for this title. You can still chat and react with the room.
            </p>
          </div>
        </div>
      )}

      {/* Buffering Indicator */}
      <AnimatePresence>
        {playbackState.isBuffering && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none"
          >
            <div className="flex flex-col items-center gap-4">
              <div className="relative">
                <div className="w-16 h-16 border-2 border-white/10 rounded-full" />
                <Loader2 className="absolute inset-0 m-auto h-8 w-8 animate-spin text-red-500" />
              </div>
              <p className="text-sm font-medium text-white/60">Buffering…</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reactions Layer */}
      <div className="absolute inset-0 pointer-events-none z-30">
        <AnimatePresence>
          {localReactions.map((r: any) => (
            <ReactionPhysics key={r.id} reaction={r} onComplete={removeReaction} />
          ))}
        </AnimatePresence>
      </div>

      {/* Controller Badge */}
      <AnimatePresence>
        {showUI && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.3 }}
            className="absolute top-4 left-4 z-40 pointer-events-none"
          >
            {canControlPlayback ? (
              <div className="flex items-center gap-2 rounded-full bg-black/50 backdrop-blur-md border border-white/10 px-3 py-1.5">
                {isHost ? (
                  <Crown size={14} className="text-amber-400" />
                ) : (
                  <Gamepad2 size={14} className="text-emerald-400" />
                )}
                <span className="text-[11px] font-semibold text-white">
                  {isHost ? "You are the Host" : "You have playback control"}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-full bg-black/50 backdrop-blur-md border border-white/10 px-3 py-1.5">
                <Lock size={14} className="text-zinc-400" />
                <span className="text-[11px] font-semibold text-zinc-300">
                  Playback controlled by {socketState?.participants?.find((p: any) => p.userId === delegatedControllerId)?.userName || "host"}
                </span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Click-to-play overlay */}
      <div
        className="absolute inset-0 z-10 cursor-pointer"
        onClick={handleTogglePlay}
        onDoubleClick={handleFullscreen}
      />

      {/* Premium Control Bar */}
      <AnimatePresence>
        {showUI && (
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 30 }}
            transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
            className="absolute bottom-0 left-0 right-0 z-40 pointer-events-none"
          >
            {/* Gradient backdrop */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent pointer-events-none" style={{ height: "140px" }} />

            <div className="relative flex flex-col gap-3 px-4 pb-4 sm:px-8 lg:px-10 pointer-events-auto">
              {/* Progress Bar */}
              <div
                className="group/progress relative h-1.5 w-full cursor-pointer"
                onMouseDown={handleProgressDragStart}
                onMouseMove={handleProgressDragMove}
                onMouseUp={handleProgressDragEnd}
                onMouseLeave={() => { handleProgressDragEnd(); handleProgressLeave(); }}
              >
                {/* Track */}
                <div className="absolute inset-0 rounded-full bg-white/10" />

                {/* Buffered */}
                <div
                  className="absolute h-full rounded-full bg-white/20"
                  style={{ width: `${bufferedPercent}%` }}
                />

                {/* Hover preview */}
                {hoverTime !== null && (
                  <div
                    className="absolute h-full rounded-full bg-white/10"
                    style={{ width: `${hoverPercent}%` }}
                  />
                )}

                {/* Played */}
                <div
                  className="absolute h-full rounded-full bg-gradient-to-r from-red-600 to-red-500 shadow-[0_0_12px_rgba(239,68,68,0.5)] transition-all duration-150"
                  style={{ width: `${progressPercent}%` }}
                />

                {/* Draggable thumb */}
                <div
                  className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 bg-white rounded-full shadow-lg transition-transform ${isDragging ? "scale-125" : "group-hover/progress:scale-110"} ${canControlPlayback ? "" : "opacity-0"}`}
                  style={{ left: `${progressPercent}%` }}
                />

                {/* Hover time tooltip */}
                {hoverTime !== null && (
                  <div
                    className="absolute bottom-5 -translate-x-1/2 px-2 py-1 rounded-md bg-black/80 text-[10px] font-semibold text-white pointer-events-none"
                    style={{ left: `${hoverPercent}%` }}
                  >
                    {formatTime(hoverTime)}
                  </div>
                )}
              </div>

              {/* Controls Row */}
              <div className="flex items-center justify-between gap-2">
                {/* Left: Play/Pause + Skip */}
                <div className="flex items-center gap-2 sm:gap-4">
                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={handleTogglePlay}
                    disabled={!canControlPlayback}
                    className="flex items-center justify-center w-10 h-10 rounded-full text-white hover:bg-white/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {playbackState.isPlaying ? (
                      <Pause size={22} fill="currentColor" />
                    ) : (
                      <Play size={22} fill="currentColor" className="ml-0.5" />
                    )}
                  </motion.button>

                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={() => handleSkip(-10)}
                    disabled={!canControlPlayback}
                    className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <RotateCcw size={18} />
                  </motion.button>

                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={() => handleSkip(10)}
                    disabled={!canControlPlayback}
                    className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <RotateCw size={18} />
                  </motion.button>

                  {/* Volume */}
                  <div
                    className="relative flex items-center"
                    onMouseEnter={() => setShowVolumeSlider(true)}
                    onMouseLeave={() => setShowVolumeSlider(false)}
                  >
                    <motion.button
                      whileTap={{ scale: 0.9 }}
                      onClick={() => setIsMuted(!isMuted)}
                      className="flex items-center justify-center w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                    >
                      {isMuted || currentVolume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
                    </motion.button>

                    <AnimatePresence>
                      {showVolumeSlider && (
                        <motion.div
                          initial={{ opacity: 0, width: 0 }}
                          animate={{ opacity: 1, width: "auto" }}
                          exit={{ opacity: 0, width: 0 }}
                          className="overflow-hidden ml-1"
                        >
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={isMuted ? 0 : currentVolume}
                            onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                            className="w-20 accent-red-500 cursor-pointer"
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Time Display */}
                  <span className="text-xs font-medium text-white/50 tabular-nums tracking-wider">
                    {formatTime(currentTime)} <span className="text-white/20 mx-1">/</span> {formatTime(duration)}
                  </span>
                </div>

                {/* Right: Settings + PiP + Fullscreen */}
                <div className="flex items-center gap-1 sm:gap-2">
                  {/* Settings (speed) */}
                  <div className="relative">
                    <motion.button
                      whileTap={{ scale: 0.9 }}
                      onClick={() => setShowSettings(!showSettings)}
                      disabled={!canControlPlayback}
                      className="flex items-center justify-center w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40"
                    >
                      <Settings size={20} />
                    </motion.button>

                    <AnimatePresence>
                      {showSettings && (
                        <motion.div
                          initial={{ opacity: 0, y: 10, scale: 0.95 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 10, scale: 0.95 }}
                          transition={{ duration: 0.2 }}
                          className="absolute bottom-full right-0 mb-3 w-44 rounded-2xl border border-white/10 bg-zinc-900/95 backdrop-blur-xl shadow-2xl overflow-hidden"
                        >
                          <div className="px-4 py-3 border-b border-white/5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-white/40">Playback Speed</p>
                          </div>
                          <div className="p-2">
                            {PLAYBACK_RATES.map((rate) => (
                              <button
                                key={rate}
                                onClick={() => handlePlaybackRateChange(rate)}
                                className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                  playbackRate === rate
                                    ? "bg-red-600/20 text-red-400"
                                    : "text-white/70 hover:bg-white/5 hover:text-white"
                                }`}
                              >
                                <Gauge size={14} />
                                {rate === 1 ? "Normal" : `${rate}x`}
                                {playbackRate === rate && <span className="ml-auto text-xs">✓</span>}
                              </button>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Picture-in-Picture */}
                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={handlePiP}
                    className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <PictureInPicture2 size={20} />
                  </motion.button>

                  {/* Fullscreen */}
                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={handleFullscreen}
                    className="flex items-center justify-center w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    {isFullscreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
                  </motion.button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Center play indicator (for members when video is paused by host) */}
      <AnimatePresence>
        {showUI && !playbackState.isPlaying && !playbackState.isBuffering && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            className="absolute inset-0 z-15 flex items-center justify-center pointer-events-none"
          >
            <div className={`flex items-center justify-center w-16 h-16 rounded-full ${canControlPlayback ? "bg-black/40 backdrop-blur-sm" : "bg-black/20 backdrop-blur-sm opacity-50"}`}>
              <Play size={28} fill="currentColor" className="text-white ml-1" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
