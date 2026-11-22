/**
 * @file useWatchProgress.ts
 * @description Watch progress hook with cross-device sync.
 * Saves progress to both localStorage (instant local cache) and the server API
 * (for cross-device synchronization). Falls back to localStorage-only when offline.
 */

"use client";

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { getDeviceId } from '@/lib/device-identity';

export interface WatchProgress {
  contentId: string;
  currentTime: number;
  duration: number;
  timestamp: number;
  title?: string;
  type?: 'movie' | 'series';
  backdrop_path?: string;
}

export function useWatchProgress() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const isAuthenticated = status === 'authenticated' && !!userId;
  const [isHydrated, setIsHydrated] = useState(false);
  const lastSyncRef = useRef<Record<string, number>>({});

  useEffect(() => {
    setIsHydrated(true);
  }, []);

  /**
   * Saves progress to localStorage (instant) and server (for cross-device sync).
   * Server sync is debounced to avoid excessive API calls.
   */
  const saveProgress = useCallback(
    async (item: WatchProgress) => {
      if (!item?.contentId) return;

      // 1. Always save to localStorage for instant local cache
      if (typeof window !== 'undefined') {
        const key = `progress_${item.contentId}`;
        try {
          localStorage.setItem(key, JSON.stringify(item));
        } catch {
          // localStorage may be full or unavailable
        }
      }

      // 2. Sync to server if authenticated (debounced per content)
      if (!isAuthenticated) return;

      const now = Date.now();
      const lastSync = lastSyncRef.current[item.contentId];
      // Debounce: only sync to server at most once every 5 seconds per content
      // First-ever sync is always allowed (lastSync === undefined)
      if (lastSync !== undefined && now - lastSync < 5000) return;
      lastSyncRef.current[item.contentId] = now;

      try {
        await fetch('/api/watch-progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            mediaId: Number(item.contentId),
            mediaType: item.type || 'movie',
            title: item.title || `Content ${item.contentId}`,
            backdropPath: item.backdrop_path,
            timeWatched: item.currentTime,
            totalDuration: item.duration,
          }),
        });
      } catch {
        // Network error - localStorage copy is the fallback
      }
    },
    [isAuthenticated, userId]
  );

  /**
   * Fetches continue watching list.
   * Prefers server data when authenticated, falls back to localStorage.
   */
  const getContinueWatching = useCallback(async () => {
    if (!isHydrated) return [];

    // If authenticated, fetch from server (cross-device data)
    if (isAuthenticated) {
      try {
        const response = await fetch('/api/watch-progress');
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data) && data.length > 0) {
            return data.map((item: any) => ({
              id: String(item.mediaId),
              type: item.mediaType || 'movie',
              title: item.title || `Content ${item.mediaId}`,
              backdrop_path: item.backdropPath || null,
              timeWatched: item.timeWatched || 0,
              totalDuration: item.totalDuration || 1,
              timestamp: new Date(item.lastWatchedAt).getTime() || 0,
            }));
          }
        }
      } catch {
        // Fall through to localStorage
      }
    }

    // Fallback: read from localStorage
    if (typeof window === 'undefined') return [];
    const items: any[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('progress_')) {
        try {
          const data = JSON.parse(localStorage.getItem(key) || '{}');
          if (data.contentId && data.currentTime > 0) {
            const completedKey = `completed_${data.contentId}`;
            const isCompleted = localStorage.getItem(completedKey);
            if (!isCompleted) {
              items.push({
                id: data.contentId,
                type: data.type || 'movie',
                title: data.title || `Content ${data.contentId}`,
                backdrop_path: data.backdrop_path || null,
                timeWatched: data.currentTime,
                totalDuration: data.duration || 1,
                timestamp: data.timestamp || 0,
              });
            }
          }
        } catch {
          // Skip invalid entries
        }
      }
    }
    return items.sort((a: any, b: any) => b.timestamp - a.timestamp);
  }, [isHydrated, isAuthenticated]);

  return {
    saveProgress,
    getContinueWatching,
    isHydrated,
    isAuthenticated,
  };
}
