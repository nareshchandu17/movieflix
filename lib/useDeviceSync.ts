/**
 * @file useDeviceSync.ts
 * @description React hook for cross-device sync via Pusher.
 * Subscribes to the user's private Pusher channel and receives real-time
 * sync events for watch progress, device registration, and device revocation.
 * Falls back to polling when Pusher is not configured.
 */

"use client";

import { useEffect, useState, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { getCsrfHeaders } from '@/lib/csrf-client';

export interface SyncEvent {
  type: 'progress' | 'watch-progress' | 'device-registered' | 'device-revoked';
  contentId?: string;
  progress?: number;
  duration?: number;
  timestamp: number;
}

interface DeviceSyncState {
  isPusherAvailable: boolean;
  isSubscribed: boolean;
  lastSyncTime: number;
  error: string | null;
}

export function useDeviceSync(onSyncEvent?: (event: SyncEvent) => void) {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const isAuthenticated = status === 'authenticated' && !!userId;

  const [state, setState] = useState<DeviceSyncState>({
    isPusherAvailable: false,
    isSubscribed: false,
    lastSyncTime: 0,
    error: null,
  });

  const callbackRef = useRef(onSyncEvent);
  callbackRef.current = onSyncEvent;

  // Check Pusher availability
  const pusherKey = process.env.NEXT_PUBLIC_PUSHER_KEY;
  const pusherCluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;
  const isPusherConfigured = !!(pusherKey && pusherCluster);

  useEffect(() => {
    if (!isAuthenticated || !userId) {
      setState({ isPusherAvailable: false, isSubscribed: false, lastSyncTime: 0, error: null });
      return;
    }

    if (!isPusherConfigured) {
      // Pusher not configured — use polling fallback, don't fake sync
      setState({
        isPusherAvailable: false,
        isSubscribed: false,
        lastSyncTime: 0,
        error: 'Real-time sync unavailable (Pusher not configured). Using polling fallback.',
      });
      return;
    }

    let channel: any = null;
    let pusher: any = null;
    let cancelled = false;

    try {
      import('pusher-js').then(({ default: Pusher }) => {
        if (cancelled) return;

        pusher = new Pusher(pusherKey!, {
          cluster: pusherCluster!,
          channelAuthorization: {
            endpoint: '/api/pusher/auth',
            transport: 'ajax',
            headersProvider: getCsrfHeaders,
          },
        });

        channel = pusher.subscribe(`private-user-${userId}`);

        channel.bind('pusher:subscription_succeeded', () => {
          setState(prev => ({
            ...prev,
            isPusherAvailable: true,
            isSubscribed: true,
            error: null,
          }));
        });

        channel.bind('pusher:subscription_error', (err: any) => {
          setState(prev => ({
            ...prev,
            isSubscribed: false,
            error: 'Failed to connect to real-time sync. Will retry.',
          }));
        });

        channel.bind('sync-progress', (data: any) => {
          setState(prev => ({ ...prev, lastSyncTime: Date.now() }));
          callbackRef.current?.({
            type: 'progress',
            contentId: data.contentId,
            progress: data.progress,
            duration: data.duration,
            timestamp: data.timestamp || Date.now(),
          });
        });

        channel.bind('sync-watch-progress', (data: any) => {
          setState(prev => ({ ...prev, lastSyncTime: Date.now() }));
          callbackRef.current?.({
            type: 'watch-progress',
            contentId: String(data.mediaId),
            progress: data.timeWatched,
            duration: data.totalDuration,
            timestamp: data.timestamp || Date.now(),
          });
        });

        channel.bind('device-registered', () => {
          setState(prev => ({ ...prev, lastSyncTime: Date.now() }));
          callbackRef.current?.({
            type: 'device-registered',
            timestamp: Date.now(),
          });
        });

        channel.bind('device-revoked', () => {
          setState(prev => ({ ...prev, lastSyncTime: Date.now() }));
          callbackRef.current?.({
            type: 'device-revoked',
            timestamp: Date.now(),
          });
        });
      });
    } catch (err) {
      setState(prev => ({
        ...prev,
        error: 'Failed to initialize real-time sync',
      }));
    }

    return () => {
      cancelled = true;
      if (channel) {
        channel.unbind_all();
        if (pusher) pusher.unsubscribe(`private-user-${userId}`);
      }
    };
  }, [isAuthenticated, userId, isPusherConfigured, pusherKey, pusherCluster]);

  return {
    ...state,
    isAuthenticated,
    isPusherConfigured,
  };
}
