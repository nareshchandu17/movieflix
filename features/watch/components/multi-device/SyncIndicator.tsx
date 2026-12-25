"use client";
import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Wifi, WifiOff, RefreshCw, Users, CheckCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { getCsrfHeaders } from '@/lib/csrf-client';

interface SyncIndicatorProps {
  profileId?: string;
  contentId?: string;
  userId?: string;
  className?: string;
}

interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  isOnline: boolean;
  lastActiveAt: string;
}

interface SyncStatus {
  isOnline: boolean;
  connectedDevices: number;
  lastSync: number;
  isSyncing: boolean;
  hasError: boolean;
  isPusherAvailable: boolean;
}

type SyncState = 'connecting' | 'online' | 'offline' | 'error' | 'no-pusher';

export default function SyncIndicator({ profileId, contentId, userId, className }: SyncIndicatorProps) {
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    isOnline: false,
    connectedDevices: 0,
    lastSync: 0,
    isSyncing: false,
    hasError: false,
    isPusherAvailable: false,
  });
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [pusherConnected, setPusherConnected] = useState(false);

  // Fetch real device list from the server
  const fetchDevices = useCallback(async () => {
    try {
      const response = await fetch('/api/devices');
      if (!response.ok) {
        setSyncStatus(prev => ({ ...prev, hasError: true, isOnline: false }));
        return;
      }
      const data = await response.json();
      if (data.success && data.devices) {
        const onlineDevices = data.devices.filter((d: DeviceInfo) => d.isOnline);
        setDevices(onlineDevices);
        setSyncStatus(prev => ({
          ...prev,
          connectedDevices: onlineDevices.length,
          isOnline: onlineDevices.length > 0,
          hasError: false,
          lastSync: Date.now(),
        }));
      }
    } catch (err) {
      setSyncStatus(prev => ({ ...prev, hasError: true, isOnline: false }));
    } finally {
      setLoading(false);
    }
  }, []);

  // Check if Pusher is configured (client-side check)
  const checkPusherAvailability = useCallback(() => {
    const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
    const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;
    return !!(key && cluster);
  }, []);

  // Subscribe to Pusher for real-time device status updates
  useEffect(() => {
    if (!userId) return;

    const isPusherAvailable = checkPusherAvailability();
    setSyncStatus(prev => ({ ...prev, isPusherAvailable }));

    // Fetch devices immediately and then every 30 seconds as a fallback
    fetchDevices();
    const pollInterval = setInterval(fetchDevices, 30_000);

    let isMounted = true;
    let activePusher: any = null;
    let activeChannel: any = null;

    // Try to use Pusher for real-time updates if configured
    if (isPusherAvailable) {
      try {
        import('pusher-js')
          .then(({ default: Pusher }) => {
            if (!isMounted) return;

            const pusher = new Pusher(process.env.NEXT_PUBLIC_PUSHER_KEY!, {
              cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER!,
              channelAuthorization: {
                endpoint: '/api/pusher/auth',
                transport: 'ajax',
                headersProvider: getCsrfHeaders,
              },
            });
            activePusher = pusher;

            const channel = pusher.subscribe(`private-user-${userId}`);
            activeChannel = channel;

            channel.bind('pusher:subscription_succeeded', () => {
              if (!isMounted) return;
              setPusherConnected(true);
              setSyncStatus(prev => ({ ...prev, isPusherAvailable: true }));
            });

            channel.bind('pusher:subscription_error', () => {
              if (!isMounted) return;
              setPusherConnected(false);
              setSyncStatus(prev => ({ ...prev, isPusherAvailable: false }));
            });

            // Listen for sync events
            channel.bind('sync-progress', () => {
              if (!isMounted) return;
              setSyncStatus(prev => ({ ...prev, isSyncing: true, lastSync: Date.now() }));
              setTimeout(() => {
                if (isMounted) setSyncStatus(prev => ({ ...prev, isSyncing: false }));
              }, 1500);
            });

            channel.bind('sync-watch-progress', () => {
              if (!isMounted) return;
              setSyncStatus(prev => ({ ...prev, isSyncing: true, lastSync: Date.now() }));
              setTimeout(() => {
                if (isMounted) setSyncStatus(prev => ({ ...prev, isSyncing: false }));
              }, 1500);
            });

            channel.bind('device-registered', () => {
              if (isMounted) fetchDevices();
            });

            channel.bind('device-revoked', () => {
              if (isMounted) fetchDevices();
            });
          })
          .catch((err) => {
            console.warn('Pusher initialization failed, using polling fallback:', err);
          });
      } catch (err) {
        console.warn('Pusher initialization failed, using polling fallback:', err);
      }
    }

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
      if (activeChannel) {
        activeChannel.unbind_all();
      }
      if (activePusher) {
        activePusher.unsubscribe(`private-user-${userId}`);
        activePusher.disconnect();
      }
      setPusherConnected(false);
    };
  }, [userId, fetchDevices, checkPusherAvailability]);

  const formatTimeAgo = (timestamp: number): string => {
    if (timestamp === 0) return 'Never';
    const now = Date.now();
    const diff = now - timestamp;
    if (diff < 5000) return 'Just now';
    if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    return `${Math.floor(diff / 3600000)}h ago`;
  };

  const getState = (): SyncState => {
    if (loading) return 'connecting';
    if (syncStatus.hasError) return 'error';
    if (!syncStatus.isPusherAvailable && !pusherConnected) return 'no-pusher';
    if (!syncStatus.isOnline) return 'offline';
    return 'online';
  };

  const state = getState();

  const getSyncIcon = () => {
    switch (state) {
      case 'connecting':
        return <Loader2 className="w-4 h-4 animate-spin text-gray-400" />;
      case 'online':
        if (syncStatus.isSyncing) return <RefreshCw className="w-4 h-4 animate-spin text-yellow-400" />;
        return <CheckCircle className="w-4 h-4 text-green-400" />;
      case 'offline':
        return <WifiOff className="w-4 h-4 text-gray-500" />;
      case 'error':
        return <AlertTriangle className="w-4 h-4 text-red-400" />;
      case 'no-pusher':
        return <Wifi className="w-4 h-4 text-yellow-500" />;
    }
  };

  const getSyncMessage = () => {
    switch (state) {
      case 'connecting':
        return 'Connecting...';
      case 'online':
        if (syncStatus.isSyncing) return 'Syncing...';
        if (syncStatus.connectedDevices > 1) return `${syncStatus.connectedDevices} devices synced`;
        return 'Synced';
      case 'offline':
        return 'Offline';
      case 'error':
        return 'Sync error';
      case 'no-pusher':
        return 'Polling sync (no real-time)';
    }
  };

  const getSyncColor = () => {
    switch (state) {
      case 'connecting': return 'text-gray-400';
      case 'online': return syncStatus.isSyncing ? 'text-yellow-400' : 'text-green-400';
      case 'offline': return 'text-gray-500';
      case 'error': return 'text-red-400';
      case 'no-pusher': return 'text-yellow-500';
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.8 }}
        className={`flex items-center space-x-2 ${className || ''}`}
        role="status"
        aria-live="polite"
        aria-label={`Sync status: ${getSyncMessage()}`}
      >
        {/* Sync Status Icon */}
        <div className={`flex items-center ${getSyncColor()}`}>
          {getSyncIcon()}
        </div>

        {/* Sync Status Message */}
        <div className={`text-xs font-medium ${getSyncColor()}`}>
          {getSyncMessage()}
        </div>

        {/* Connected Devices Indicator */}
        {state === 'online' && syncStatus.connectedDevices > 1 && (
          <div className="flex items-center space-x-1">
            <Users className="w-3 h-3 text-blue-400" />
            <span className="text-xs text-blue-400">
              {syncStatus.connectedDevices}
            </span>
          </div>
        )}

        {/* Last Sync Time */}
        {state === 'online' && syncStatus.lastSync > 0 && !syncStatus.isSyncing && (
          <div className="text-xs text-gray-400">
            {formatTimeAgo(syncStatus.lastSync)}
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
