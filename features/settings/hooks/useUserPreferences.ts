/**
 * @file useUserPreferences.ts
 * @description Custom React state hook backed by NextAuth session cookies and real MovieFlix APIs.
 */

"use client";

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { getCsrfHeaders } from '@/lib/csrf-client';

export interface WatchlistItem {
  contentId: string;
  contentType: 'movie' | 'series' | 'episode';
  addedAt: Date;
  metadata?: {
    title?: string;
    poster?: string;
    overview?: string;
  };
}

export interface WatchHistoryItem {
  contentId: string;
  contentType: 'movie' | 'series' | 'episode';
  watchedAt: Date;
  duration: number;
  progress: number;
  metadata?: {
    title?: string;
    season?: number;
    episode?: number;
    seriesId?: string;
  };
}

export interface EpisodeProgress {
  seriesId: string;
  seasonNumber: number;
  episodeId: string;
  progress: number;
  lastWatchedAt: Date;
  duration: number;
}

export interface UserSettings {
  autoplay: boolean;
  subtitles: boolean;
  subtitleLanguage: string;
  audioLanguage: string;
  videoQuality: 'auto' | 'low' | 'medium' | 'high';
}

export interface UserPreferences {
  _id: string;
  userId: string;
  profileId: string;
  watchlist: WatchlistItem[];
  watchHistory: WatchHistoryItem[];
  episodeProgress: EpisodeProgress[];
  settings: UserSettings;
  createdAt: Date;
  updatedAt: Date;
}

interface UseUserPreferencesReturn {
  preferences: UserPreferences | null;
  loading: boolean;
  error: string | null;
  addToWatchlist: (contentId: string, contentType: 'movie' | 'series' | 'episode', metadata?: any) => Promise<void>;
  removeFromWatchlist: (contentId: string) => Promise<void>;
  isInWatchlist: (contentId: string) => boolean;
  addToWatchHistory: (contentId: string, contentType: 'movie' | 'series' | 'episode', duration: number, progress: number, metadata?: any) => Promise<void>;
  updateEpisodeProgress: (seriesId: string, seasonNumber: number, episodeId: string, progress: number, duration: number) => Promise<void>;
  getEpisodeProgress: (seriesId: string, seasonNumber: number, episodeId: string) => EpisodeProgress | null;
  updateSettings: (settings: Partial<UserSettings>) => Promise<void>;
  refresh: () => Promise<void>;
}

const DEFAULT_SETTINGS: UserSettings = {
  autoplay: true,
  subtitles: true,
  subtitleLanguage: 'en',
  audioLanguage: 'en',
  videoQuality: 'auto',
};

export function useUserPreferences(): UseUserPreferencesReturn {
  const { data: session, status } = useSession();
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPreferences = useCallback(async () => {
    if (status === 'loading') return;
    if (status !== 'authenticated' || !session?.user?.id) {
      setPreferences(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const [settingsRes, historyRes] = await Promise.all([
        fetch('/api/settings'),
        fetch('/api/history/continue'),
      ]);

      const settingsJson = settingsRes.ok ? await settingsRes.json().catch(() => null) : null;
      const historyJson = historyRes.ok ? await historyRes.json().catch(() => null) : null;

      const apiSettings = settingsJson?.settings;
      const mappedSettings: UserSettings = {
        autoplay: apiSettings?.appearance?.autoplay ?? DEFAULT_SETTINGS.autoplay,
        subtitles: apiSettings?.appearance?.subtitles ?? DEFAULT_SETTINGS.subtitles,
        subtitleLanguage: apiSettings?.appearance?.language ?? DEFAULT_SETTINGS.subtitleLanguage,
        audioLanguage: apiSettings?.appearance?.language ?? DEFAULT_SETTINGS.audioLanguage,
        videoQuality:
          apiSettings?.appearance?.quality === 'ultra'
            ? 'high'
            : apiSettings?.appearance?.quality ?? DEFAULT_SETTINGS.videoQuality,
      };

      const historyItems: WatchHistoryItem[] = Array.isArray(historyJson?.data)
        ? historyJson.data.map((item: any) => ({
            contentId: String(item.contentId ?? ''),
            contentType: item.contentType || 'movie',
            watchedAt: item.lastWatchedAt ? new Date(item.lastWatchedAt) : new Date(),
            duration: Number(item.duration || 0),
            progress: Number(item.progressPercentage ?? item.progress ?? 0),
            metadata: {
              title: item.title,
              season: item.seasonNumber,
              episode: item.episodeNumber,
              seriesId: item.seriesId ? String(item.seriesId) : undefined,
            },
          }))
        : [];

      const now = new Date();
      setPreferences({
        _id: session.user.id,
        userId: session.user.id,
        profileId: '',
        watchlist: [],
        watchHistory: historyItems,
        episodeProgress: [],
        settings: mappedSettings,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      console.error('Error fetching user preferences:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch preferences');
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id, status]);

  const addToWatchlist = useCallback(async (
    contentId: string,
    contentType: 'movie' | 'series' | 'episode',
    metadata?: any
  ) => {
    if (status !== 'authenticated') return;

    const response = await fetch('/api/collections/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getCsrfHeaders() },
      body: JSON.stringify({
        tmdbId: Number(contentId) || contentId,
        mediaType: contentType === 'episode' ? 'series' : contentType,
        title: metadata?.title,
        posterPath: metadata?.poster,
        overview: metadata?.overview,
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || 'Failed to add to watchlist');
    }

    await fetchPreferences();
  }, [status, fetchPreferences]);

  const removeFromWatchlist = useCallback(async (contentId: string) => {
    if (status !== 'authenticated') return;

    const response = await fetch('/api/collections/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getCsrfHeaders() },
      body: JSON.stringify({ tmdbId: Number(contentId) || contentId }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || 'Failed to remove from watchlist');
    }

    await fetchPreferences();
  }, [status, fetchPreferences]);

  const isInWatchlist = useCallback((contentId: string) => {
    if (!preferences) return false;
    return preferences.watchlist.some((item) => item.contentId === contentId);
  }, [preferences]);

  const addToWatchHistory = useCallback(async (
    contentId: string,
    contentType: 'movie' | 'series' | 'episode',
    duration: number,
    progress: number
  ) => {
    if (status !== 'authenticated') return;

    const response = await fetch('/api/history/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getCsrfHeaders() },
      body: JSON.stringify({ contentId, contentType, duration, progress }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || 'Failed to add to watch history');
    }

    await fetchPreferences();
  }, [status, fetchPreferences]);

  const updateEpisodeProgress = useCallback(async (
    seriesId: string,
    _seasonNumber: number,
    episodeId: string,
    progress: number,
    duration: number
  ) => {
    if (status !== 'authenticated') return;

    const response = await fetch('/api/history/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getCsrfHeaders() },
      body: JSON.stringify({
        contentId: episodeId || seriesId,
        contentType: 'episode',
        progress,
        duration,
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || 'Failed to update episode progress');
    }

    await fetchPreferences();
  }, [status, fetchPreferences]);

  const getEpisodeProgress = useCallback((
    seriesId: string,
    seasonNumber: number,
    episodeId: string
  ) => {
    if (!preferences) return null;
    return (
      preferences.episodeProgress.find(
        (item) =>
          item.seriesId === seriesId &&
          item.seasonNumber === seasonNumber &&
          item.episodeId === episodeId
      ) || null
    );
  }, [preferences]);

  const updateSettings = useCallback(async (newSettings: Partial<UserSettings>) => {
    if (status !== 'authenticated') return;

    const currentRes = await fetch('/api/settings');
    if (!currentRes.ok) {
      throw new Error('Failed to load current settings');
    }
    const currentData = await currentRes.json();
    const existing = currentData.settings;

    const response = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getCsrfHeaders() },
      body: JSON.stringify({
        profile: {
          firstName: existing.profile?.firstName,
          lastName: existing.profile?.lastName,
          phone: existing.profile?.phone,
          avatar: existing.profile?.avatar,
        },
        notifications: existing.notifications,
        privacy: {
          profileVisibility: existing.privacy?.profileVisibility,
          watchHistoryVisibility: existing.privacy?.watchHistoryVisibility,
          dataCollection: existing.privacy?.dataCollection,
        },
        appearance: {
          theme: existing.appearance?.theme,
          language: newSettings.subtitleLanguage ?? newSettings.audioLanguage ?? existing.appearance?.language,
          subtitles: newSettings.subtitles ?? existing.appearance?.subtitles,
          autoplay: newSettings.autoplay ?? existing.appearance?.autoplay,
          quality: newSettings.videoQuality ?? existing.appearance?.quality,
        },
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || 'Failed to update settings');
    }

    await fetchPreferences();
  }, [status, fetchPreferences]);

  const refresh = useCallback(async () => {
    await fetchPreferences();
  }, [fetchPreferences]);

  useEffect(() => {
    fetchPreferences();
  }, [fetchPreferences]);

  return {
    preferences,
    loading,
    error,
    addToWatchlist,
    removeFromWatchlist,
    isInWatchlist,
    addToWatchHistory,
    updateEpisodeProgress,
    getEpisodeProgress,
    updateSettings,
    refresh,
  };
}
