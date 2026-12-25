"use client";

import React, { useState } from "react";
import Link from "next/link";
import CatchUpModal from "@/features/watch/components/video/CatchUpModal";
import { ReactionRecorder } from "@/features/social/components/reactions/ReactionRecorder";
import { History, Camera, Play } from "lucide-react";

interface MediaPlayerProps {
  mediaId: string | number;
  title: string;
  type?: "movie" | "tv";
  season?: number;
  episode?: number;
  className?: string;
  currentTimestamp?: number;
  skippedFrom?: number;
  skippedTo?: number;
}

const MediaPlayer = ({
  mediaId,
  title,
  type = "movie",
  season,
  episode,
  className = "",
  currentTimestamp = 0,
  skippedFrom = 0,
  skippedTo = 0,
}: MediaPlayerProps) => {
  const [showModal, setShowModal] = useState(false);

  // Reaction Clips State
  const [isSessionActive, setIsSessionActive] = useState(false);

  const watchQuery = new URLSearchParams();
  if (type === "tv") {
    watchQuery.set("type", "tv");
    if (season) watchQuery.set("season", String(season));
    if (episode) watchQuery.set("episode", String(episode));
  }
  const watchHref = `/watch/${mediaId}${watchQuery.toString() ? `?${watchQuery.toString()}` : ""}`;
  const hasSkipRange = skippedTo > skippedFrom;

  return (
    <div className={`glass-container p-4 lg:p-6 ${className}`}>
      <div className="relative">
        <div className="mb-4 flex justify-between items-center">
          <div>
            <h2 className="text-xl lg:text-2xl font-bold text-white mb-2">
              Watch {title}
              {type === "tv" && season && episode && (
                <span className="text-primary ml-2 text-lg">
                  S{season}E{episode}
                </span>
              )}
            </h2>
            <div className="w-48 h-px bg-gradient-to-r from-primary to-transparent" />
          </div>
          
          <div className="flex gap-3">
            <button 
              type="button"
              onClick={() => setIsSessionActive(!isSessionActive)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all border ${
                isSessionActive 
                  ? 'bg-blue-500/20 border-blue-500/50 text-blue-400' 
                  : 'bg-white/10 border-white/10 text-white/60 hover:bg-white/20'
              }`}
            >
              <Camera className="w-4 h-4" /> 
              {isSessionActive ? 'Reaction Session Active' : 'Start Reaction Session'}
            </button>
            <button 
              type="button"
              onClick={() => setShowModal(true)}
              disabled={!hasSkipRange}
              title={hasSkipRange ? "Get a catch-up summary" : "Open in Watch Player to track playback progress"}
              className="flex items-center gap-2 px-4 py-2 bg-white/10 hover:bg-white/20 rounded-xl text-sm font-bold transition-all border border-white/10 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <History className="w-4 h-4 text-primary" /> Catch Up
            </button>
          </div>
        </div>

        <div className="relative">
          <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-zinc-950 border border-white/10 flex flex-col items-center justify-center p-6 text-center gap-4">
            <div className="w-16 h-16 rounded-full bg-red-600/20 border border-red-500/30 flex items-center justify-center">
              <Play className="w-7 h-7 text-red-500 fill-red-500 ml-0.5" />
            </div>
            <div className="space-y-1 max-w-md">
              <h3 className="text-white font-bold text-lg">Ready to watch {title}</h3>
              <p className="text-zinc-400 text-sm">
                Launch the MovieFlix Watch Player for authorized playback with synced progress and reaction timestamps.
              </p>
            </div>
            <Link
              href={watchHref}
              className="px-6 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm transition-colors flex items-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              Open in Watch Player
            </Link>
          </div>

          <div
            className="absolute -inset-2 bg-gradient-to-r from-primary/10 via-blue-500/10 
                        to-primary/10 rounded-2xl blur-xl opacity-50 -z-10"
          />

          {showModal && hasSkipRange && (
            <CatchUpModal 
              contentId={mediaId.toString()}
              contentType={type === "movie" ? "Movie" : "Series"}
              skippedFrom={skippedFrom}
              skippedTo={skippedTo}
              onClose={() => setShowModal(false)}
            />
          )}

          {/* Feature: Reaction Clips */}
          {isSessionActive && (
            <ReactionRecorder 
              movieId={mediaId.toString()}
              movieTitle={title}
              movieTimestamp={currentTimestamp}
              isOpen={isSessionActive}
              onClose={() => setIsSessionActive(false)}
            />
          )}
        </div>

        <div className="mt-4 text-center">
          <p className="text-gray-400 text-sm">
            Streaming in high quality • Auto-adjusts to your connection
          </p>
        </div>
      </div>
    </div>
  );
};

export default MediaPlayer;

