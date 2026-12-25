"use client";
import { createContext, useContext, useEffect, useState, useRef, ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import { getDeviceId } from '@/lib/device-identity';
import { getCsrfHeaders } from '@/lib/csrf-client';

interface WatchHistoryItem {
  _id: string;
  contentId: string;
  contentType: 'movie' | 'series' | 'episode';
  progress: number;
  duration: number;
  completed: boolean;
  lastWatchedAt: string;
  progressPercentage: number;
  timeRemaining: number;
  formattedProgress: string;
  formattedDuration: string;
  formattedTimeRemaining: string;
}

interface WatchHistoryContextType {
  continueWatching: WatchHistoryItem[];
  watchHistory: WatchHistoryItem[];
  loading: boolean;
  /** True when the user is authenticated but has no active profile selected */
  needsProfileSelection: boolean;
  updateProgress: (contentId: string, progress: number, duration: number, contentType?: string) => Promise<void>;
  getProgress: (contentId: string) => Promise<WatchHistoryItem | null>;
  clearHistory: (contentId?: string, olderThan?: number) => Promise<void>;
  refreshHistory: () => Promise<void>;
  totalWatchTime: number;
  completedCount: number;
  inProgressCount: number;
}

const WatchHistoryContext = createContext<WatchHistoryContextType | undefined>(undefined);

export function WatchHistoryProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const isAuthenticated = status === 'authenticated' && !!userId;

  const [continueWatching, setContinueWatching] = useState<WatchHistoryItem[]>([]);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [needsProfileSelection, setNeedsProfileSelection] = useState(false);
  const fetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const totalWatchTime = watchHistory.reduce((sum, item) => sum + (item.progress || 0), 0);
  const completedCount = watchHistory.filter((item) => item.completed).length;
  const inProgressCount = watchHistory.filter((item) => !item.completed && item.progress > 0).length;

  const fetchWatchHistory = async () => {
    if (!isAuthenticated) {
      setContinueWatching([]);
      setWatchHistory([]);
      setNeedsProfileSelection(false);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);

      // Fetch continue watching — check for no-profile state explicitly
      try {
        const continueResponse = await fetch('/api/history/continue?limit=20');
        if (continueResponse.ok) {
          const continueData = await continueResponse.json();
          if (continueData.success) {
            setContinueWatching(continueData.data || []);
            // API returns success:true with empty data and a message when no profile is selected
            const hasNoProfileMessage = continueData.message?.toLowerCase().includes('no active profile');
            setNeedsProfileSelection(hasNoProfileMessage && (continueData.data?.length ?? 0) === 0);
          }
        } else if (continueResponse.status === 400) {
          // 400 means no active profile (from /api/history route)
          setNeedsProfileSelection(true);
          setContinueWatching([]);
        }
      } catch {
        setContinueWatching([]);
      }

      // Fetch complete history
      try {
        const historyResponse = await fetch('/api/history?limit=50');
        if (historyResponse.ok) {
          const historyData = await historyResponse.json();
          if (historyData.success) {
            setWatchHistory(historyData.history || []);
          }
        }
      } catch {
        setWatchHistory([]);
      }
    } catch {
      setContinueWatching([]);
      setWatchHistory([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      fetchWatchHistory();
    } else {
      setContinueWatching([]);
      setWatchHistory([]);
      setNeedsProfileSelection(false);
      setLoading(false);
    }
  }, [isAuthenticated, userId]);

  const debouncedFetchHistory = () => {
    if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current);
    fetchTimeoutRef.current = setTimeout(() => fetchWatchHistory(), 1000);
  };

  const updateProgress = async (
    contentId: string,
    progress: number,
    duration: number,
    contentType: string = 'movie'
  ) => {
    if (!isAuthenticated) return;

    try {
      const deviceId = getDeviceId();
      const response = await fetch('/api/history/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getCsrfHeaders() },
        body: JSON.stringify({
          contentId,
          progress,
          duration,
          contentType,
          deviceId,
          device: 'web',
          quality: 'auto',
        }),
      });

      if (response.ok) {
        debouncedFetchHistory();
      }
    } catch {
      // Silent fail - progress updates are best-effort
    }
  };

  const getProgress = async (contentId: string): Promise<WatchHistoryItem | null> => {
    if (!isAuthenticated) return null;
    try {
      const response = await fetch(`/api/history/progress?contentId=${contentId}`);
      if (!response.ok) return null;
      const data = await response.json();
      return data.success && data.data ? data.data : null;
    } catch {
      return null;
    }
  };

  const clearHistory = async (contentId?: string, olderThan?: number) => {
    if (!isAuthenticated) return;
    try {
      const params = new URLSearchParams();
      if (contentId) params.append('contentId', contentId);
      if (olderThan) params.append('olderThan', olderThan.toString());

      const response = await fetch(`/api/history?${params}`, { method: 'DELETE', headers: { ...getCsrfHeaders() } });
      if (response.ok) {
        debouncedFetchHistory();
      }
    } catch {
      // Silent fail
    }
  };

  const refreshHistory = async () => {
    debouncedFetchHistory();
  };

  const value: WatchHistoryContextType = {
    continueWatching,
    watchHistory,
    loading,
    needsProfileSelection,
    updateProgress,
    getProgress,
    clearHistory,
    refreshHistory,
    totalWatchTime,
    completedCount,
    inProgressCount,
  };

  return (
    <WatchHistoryContext.Provider value={value}>
      {children}
    </WatchHistoryContext.Provider>
  );
}

export function useWatchHistory() {
  const context = useContext(WatchHistoryContext);
  if (context === undefined) {
    throw new Error('useWatchHistory must be used within a WatchHistoryProvider');
  }
  return context;
}

export default WatchHistoryContext;
