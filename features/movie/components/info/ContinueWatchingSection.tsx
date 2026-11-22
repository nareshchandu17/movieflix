"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useWatchProgress } from "@/lib/useWatchProgress";
import SectionHeader from "@/features/shared/components/layout/SectionHeader";
import { useSession } from "next-auth/react";

const ContinueWatchingSection = () => {
  const { getContinueWatching, isHydrated, isAuthenticated } = useWatchProgress();
  const { status } = useSession();
  const [continueWatching, setContinueWatching] = useState<any[]>([]);
  const [needsProfileSelection, setNeedsProfileSelection] = useState(false);

  useEffect(() => {
    if (!isHydrated) return;

    if (!isAuthenticated) {
      setNeedsProfileSelection(false);
      return;
    }

    // Check the history/continue endpoint to detect missing profile state
    // (useWatchProgress fetches /api/watch-progress which is user-scoped,
    // but profile selection state comes from /api/history/continue)
    fetch('/api/history/continue?limit=1')
      .then(async (res) => {
        if (res.status === 400) {
          // 400 = no active profile
          setNeedsProfileSelection(true);
          return;
        }
        if (res.ok) {
          const data = await res.json();
          const noProfile = data.message?.toLowerCase().includes('no active profile');
          setNeedsProfileSelection(!!noProfile);
        }
      })
      .catch(() => {
        // Network error — don't show a spurious profile prompt
        setNeedsProfileSelection(false);
      });

    getContinueWatching().then(setContinueWatching).catch(() => {});
  }, [isHydrated, isAuthenticated, getContinueWatching]);

  // Not yet hydrated
  if (!isHydrated) return null;

  // Authenticated but no profile selected → show guidance
  if (isAuthenticated && needsProfileSelection) {
    return (
      <div className="py-12">
        <SectionHeader title="">
          <h2 className="text-2xl font-bold text-white">Continue Watching</h2>
        </SectionHeader>
        <div className="flex flex-col items-center justify-center py-12 space-y-4 bg-gray-900/40 rounded-xl border border-gray-700/50">
          <p className="text-gray-300 text-base">
            Select a profile to see your watch progress
          </p>
          <Link
            href="/profiles/select"
            className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded transition-colors"
          >
            Choose Profile
          </Link>
        </div>
      </div>
    );
  }

  // No items to show (and no profile issue) — stay silent
  if (continueWatching.length === 0) return null;

  return (
    <div className="py-12">
      <SectionHeader title="">
        <h2 className="text-2xl font-bold text-white">Continue Watching For You</h2>
      </SectionHeader>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
        {continueWatching.map((item) => {
          const href = item.type === "tv" ? `/series/${item.id}` : `/movie/${item.id}`;
          const backdropUrl = item.backdrop_path
            ? `https://image.tmdb.org/t/p/w342${item.backdrop_path}`
            : "https://i.imgur.com/wjVuAGb.png";

          const progressPercentage =
            (item.timeWatched / item.totalDuration) * 100;

          return (
            <Link key={`${item.type}-${item.id}`} href={href}>
              <div className="group relative rounded-lg overflow-hidden cursor-pointer hover:shadow-2xl transition-all duration-300">
                {/* Image */}
                <div className="relative aspect-video bg-gray-900 overflow-hidden rounded-lg">
                  <Image
                    src={backdropUrl}
                    alt={item.title}
                    fill
                    className="object-cover group-hover:scale-110 transition-transform duration-300"
                    sizes="(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 250px"
                    unoptimized
                  />
                  {/* Overlay gradient */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                </div>

                {/* Progress bar */}
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-gray-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-600 transition-all duration-300"
                    style={{ width: `${progressPercentage}%` }}
                  />
                </div>

                {/* Hover overlay */}
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center rounded-lg">
                  <div className="text-center">
                    <div className="text-white text-xs font-semibold mb-2">
                      {progressPercentage.toFixed(0)}% watched
                    </div>
                    <button className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white text-xs rounded font-semibold transition-colors">
                      Resume
                    </button>
                  </div>
                </div>

                {/* Title */}
                <div className="p-2 bg-gray-900/50 backdrop-blur-sm">
                  <h3 className="text-white text-xs font-semibold line-clamp-2">
                    {item.title}
                  </h3>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
};

export default ContinueWatchingSection;
