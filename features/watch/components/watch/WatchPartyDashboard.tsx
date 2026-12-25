"use client";

import React from "react";

import { Shield, Play, Pause, Lock, Zap, Activity, CircleOff } from "lucide-react";
import { motion } from "framer-motion";

interface WatchPartyDashboardProps {
  isHost: boolean;
  isPlaying: boolean;
  isConnected: boolean;
  roomApiResponseMs: number | null;
  hasVideoSource: boolean;
  onPlay?: () => void;
  onPause?: () => void;
  onSeek?: (time: number) => void;
  onManage?: () => void;
  movieTitle?: string;
  hostName?: string;
}

export const WatchPartyDashboard = React.memo(({ 
  isHost, 
  isPlaying, 
  isConnected,
  roomApiResponseMs,
  hasVideoSource,
  onPlay,
  onPause,
  onSeek,
  onManage,
  movieTitle,
  hostName = 'Host'
}: WatchPartyDashboardProps) => {
  const cards = [
    {
      id: 'host',
      title: 'Host Controls',
      subtitle: isHost ? 'You are the host' : `${hostName} is hosting`,
      icon: <Shield className="text-red-500" size={20} />,
      action: isHost ? 'Manage' : null,
      bg: 'bg-red-500/5',
      border: 'border-red-500/10'
    },
    {
      id: 'playback',
      title: 'Playback',
      subtitle: !hasVideoSource
        ? 'No video source is configured'
        : isPlaying ? 'Room playback state: playing' : 'Room playback state: paused',
      icon: !hasVideoSource
        ? <CircleOff className="text-zinc-500" size={20} />
        : isPlaying
          ? <Pause className="text-violet-500" size={20} />
          : <Play className="text-violet-500" size={20} />,
      locked: !isHost || !hasVideoSource,
      bg: 'bg-violet-500/5',
      border: 'border-violet-500/10'
    },
    {
      id: 'connection',
      title: 'Room connection',
      subtitle: isConnected
        ? roomApiResponseMs === null ? 'API response not measured' : `Room API response · ${roomApiResponseMs}ms`
        : 'Realtime connection unavailable',
      icon: isConnected
        ? <Zap className="text-emerald-500" size={20} />
        : <Activity className="text-amber-400" size={20} />,
      bg: isConnected ? 'bg-emerald-500/5' : 'bg-amber-500/5',
      border: isConnected ? 'border-emerald-500/10' : 'border-amber-500/10'
    }
  ];

  return (
    <div className="grid grid-cols-1 gap-4 px-4 md:grid-cols-3 md:px-8 mt-4 mb-4">
      {cards.map((card) => (
        <motion.div
          key={card.id}
          whileHover={card.id !== 'playback' || (isHost && hasVideoSource) ? { y: -2, scale: 1.01 } : undefined}
          onClick={() => {
            if (card.id === 'playback' && isHost && hasVideoSource) {
              if (isPlaying) onPause?.();
              else onPlay?.();
            }
          }}
          className={`relative p-4 rounded-2xl bg-zinc-900/40 border border-white/5 flex items-center gap-4 group transition-all shadow-xl ${
            card.id === 'playback' && isHost && hasVideoSource ? 'cursor-pointer hover:border-violet-500/30' : 'cursor-default'
          }`}
        >
          <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-white/5 flex items-center justify-center shrink-0">
            {card.icon}
          </div>
          
          <div className="flex flex-col min-w-0">
            <h3 className="text-xs font-bold text-white tracking-tight truncate">
              {card.title}
            </h3>
            <p className="text-[11px] sm:text-xs font-medium text-zinc-500 mt-0.5 line-clamp-1">
              {card.subtitle}
            </p>
          </div>

          <div className="ml-auto">
            {card.id === 'playback' && isHost && hasVideoSource && (
               <div className="w-6 h-6 rounded-full bg-violet-500/10 flex items-center justify-center text-violet-500">
                  {isPlaying ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
               </div>
            )}
            {card.action && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onManage?.();
                }}
                disabled={!onManage}
                className="px-2 py-1 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-[9px] font-bold text-white uppercase tracking-widest transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {card.action}
              </button>
            )}
            {card.locked && !isHost && (
              <Lock size={12} className="text-zinc-600" />
            )}
          </div>
        </motion.div>
      ))}
    </div>
  );
});

WatchPartyDashboard.displayName = "WatchPartyDashboard";
