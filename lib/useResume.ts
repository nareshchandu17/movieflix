/**
 * @file useResume.ts
 * @description Resume data hook — localStorage-backed only.
 *
 * NOTE: This hook is not imported by any active UI component (confirmed by
 * grep search: zero consumers outside lib/useResume.ts itself).
 * It is retained in its original localStorage-only form to avoid breaking
 * any future consumer that might depend on its API shape.
 *
 * For cross-device progress that persists across refreshes and devices, use
 * WatchHistoryContext (features/history/components/WatchHistoryContext.tsx)
 * or useWatchProgress (lib/useWatchProgress.ts) instead.
 */

import { useState, useEffect } from 'react';
import { ResumeData } from './types';

export function useResume() {
  const [resumeData, setResumeData] = useState<ResumeData[]>([]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem('resumeData');
      if (stored) {
        setResumeData(JSON.parse(stored));
      }
    } catch {
      // localStorage unavailable
    }
  }, []);

  const updateProgress = (id: number, type: 'movie' | 'tv', progress: number) => {
    const existingIndex = resumeData.findIndex(r => r.id === id && r.type === type);
    const newData: ResumeData = {
      id,
      type,
      progress,
      lastWatched: new Date().toISOString(),
    };

    let updated: ResumeData[];
    if (existingIndex >= 0) {
      updated = [...resumeData];
      updated[existingIndex] = newData;
    } else {
      updated = [...resumeData, newData];
    }

    setResumeData(updated);
    try {
      localStorage.setItem('resumeData', JSON.stringify(updated));
    } catch {
      // localStorage unavailable
    }
  };

  const getProgress = (id: number, type: 'movie' | 'tv') => {
    const item = resumeData.find(r => r.id === id && r.type === type);
    return item ? item.progress : 0;
  };

  const markAsWatched = (id: number, type: 'movie' | 'tv') => {
    updateProgress(id, type, 100);
  };

  const startOver = (id: number, type: 'movie' | 'tv') => {
    updateProgress(id, type, 0);
  };

  const isWatched = (id: number, type: 'movie' | 'tv') => {
    return getProgress(id, type) === 100;
  };

  return {
    resumeData,
    updateProgress,
    getProgress,
    markAsWatched,
    startOver,
    isWatched,
  };
}
