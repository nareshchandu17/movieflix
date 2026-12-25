"use client";

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Play, Volume2, Send, Music } from 'lucide-react';
import { toast } from 'sonner';
import { ReactionActions } from './ReactionActions';
import { useSession } from 'next-auth/react';
import { getCsrfHeaders } from '@/lib/csrf-client';

interface Reaction {
  _id: string;
  movieId: number;
  videoUrl: string;
  thumbnailUrl: string;
  caption?: string;
  userName?: string;
  likes: number;
  views: number;
}

interface ReactionCardProps {
  reaction: Reaction;
  isActive: boolean;
}

export function ReactionCard({ reaction, isActive }: ReactionCardProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasViewed, setHasViewed] = useState(false);
  const { status } = useSession();

  useEffect(() => {
    if (!videoRef.current) return;

    if (isActive) {
      videoRef.current.play().catch(() => undefined);
    } else {
      videoRef.current.pause();
      videoRef.current.currentTime = 0;
    }
  }, [isActive]);

  useEffect(() => {
    let viewTimer: NodeJS.Timeout | undefined;

    if (isActive && !hasViewed && status === 'authenticated') {
      viewTimer = setTimeout(() => {
        fetch(`/api/reactions/${reaction._id}/view`, { method: 'POST', headers: { ...getCsrfHeaders() } })
          .catch(() => undefined);
        setHasViewed(true);
      }, 2000);
    }

    return () => {
      if (viewTimer) clearTimeout(viewTimer);
    };
  }, [isActive, hasViewed, reaction._id, status]);

  return (
    <div className="w-full h-full snap-center flex justify-center items-center py-4">
      {/* Container for Video + Actions to match Instagram layout */}
      <div className="w-full max-w-[500px] h-full max-h-[85vh] flex gap-4">
         
         {/* Video Container (left side) */}
         <div className="flex-1 bg-zinc-950 rounded-[24px] overflow-hidden relative shadow-2xl border border-zinc-800">
            {/* Audio icon */}
            <div className="absolute top-6 right-4 z-20">
               <Volume2 className="w-5 h-5 text-white drop-shadow-md" />
            </div>

            <video
              ref={videoRef}
              src={reaction.videoUrl}
              poster={reaction.thumbnailUrl}
              className="w-full h-full object-cover"
              loop
              playsInline
              muted={false}
            />

            {/* Bottom Info Area */}
            <div className="absolute bottom-0 left-0 right-0 pt-32 pb-4 px-4 bg-gradient-to-t from-black via-black/60 to-transparent z-10">
              {reaction.caption && (
                <p className="text-white text-base font-medium italic mb-4 drop-shadow-lg pr-8">
                  {reaction.caption}
                </p>
              )}
              
              {/* User Info */}
              <div className="flex items-center gap-3 mb-4">
                 <div className="w-8 h-8 rounded-full bg-zinc-800 overflow-hidden flex items-center justify-center border border-zinc-600">
                    <span className="text-xs font-bold text-white">
                      {(reaction.userName || 'V').charAt(0).toUpperCase()}
                    </span>
                 </div>
                 <span className="text-white font-semibold text-sm">
                   {reaction.userName || 'Viewer'}
                 </span>
              </div>

              {/* Meta Info */}
              <div className="space-y-1 mb-4 text-xs text-zinc-300">
                 <p className="flex items-center gap-2">🎬 Movie ID: {reaction.movieId}</p>
                 <p className="flex items-center gap-2">👁 Views: {reaction.views}</p>
              </div>
              
              <Link href={`/movie/${reaction.movieId}`}>
                <div className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-red-800 to-red-950 hover:from-red-700 hover:to-red-900 px-4 py-3 rounded-xl transition-all border border-red-500/30">
                  <Play className="w-4 h-4 text-white fill-white" />
                  <span className="text-white font-bold text-sm">Watch Full Movie</span>
                </div>
              </Link>
            </div>
         </div>

         {/* Actions Container (right side outside the video) */}
         <div className="w-[60px] flex flex-col justify-end items-center pb-8 shrink-0">
            <ReactionActions reactionId={reaction._id} initialLikes={reaction.likes} initialViews={reaction.views} />

            <div className="flex flex-col items-center mt-6">
               <button
                 type="button"
                 aria-label="Share reaction"
                 onClick={async () => {
                   const url = `${window.location.origin}/movie/${reaction.movieId}/reactions`;
                   try {
                     await navigator.clipboard.writeText(url);
                     toast.success('Reaction link copied!');
                   } catch {
                     toast.error('Failed to copy link');
                   }
                 }}
                 className="p-3 rounded-full mb-1 hover:bg-white/10 transition-colors"
               >
                  <Send className="w-7 h-7 text-white" />
               </button>
               <span className="text-white text-[10px] font-semibold drop-shadow-md">Share</span>
            </div>

            {/* Music disc */}
            <div className="mt-8 rounded-full border-2 border-zinc-700 p-0.5 animate-spin-slow">
               <div className="w-8 h-8 rounded-full bg-zinc-900 flex justify-center items-center">
                  <Music className="w-3 h-3 text-zinc-400" />
               </div>
            </div>
         </div>

      </div>
    </div>
  );
}
