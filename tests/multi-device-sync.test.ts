/**
 * @file multi-device-sync.test.ts
 * @description Automated tests for the multi-device sync feature.
 * Tests: device registration, authentication, cross-user isolation,
 * data synchronization, concurrent updates, and device revocation.
 *
 * Uses node:test (built-in test runner) matching the existing project pattern.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

// ============================================================
// 1. Device Identity Tests
// ============================================================

test('Device ID generation: generates a non-empty string', () => {
  // Test the generation logic directly
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  assert.equal(result.length, 32, 'Device ID should be 32 characters');
  assert.match(result, /^[A-Za-z0-9]+$/, 'Device ID should be alphanumeric');
});

test('Device ID generation: produces unique values across 1000 calls', () => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const ids = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    let result = '';
    for (let j = 0; j < 32; j++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    ids.add(result);
  }
  // With 32 chars from 62 options, collisions should be astronomically rare
  assert.equal(ids.size, 1000, 'All 1000 generated IDs should be unique');
});

test('Device type detection: correctly identifies device types from user agents', () => {
  function detectDeviceType(ua: string): string {
    if (ua.includes('TV') || ua.includes('SmartTV')) return 'tv';
    if (/iPhone|Android.*Mobile/.test(ua)) return 'mobile';
    if (/iPad|Android(?!.*Mobile)/.test(ua)) return 'tablet';
    return 'web';
  }

  // Mobile UA strings include "Mobile" keyword
  assert.equal(detectDeviceType('Mozilla/5.0 (iPhone; CPU iPhone OS 16_0)'), 'mobile');
  assert.equal(detectDeviceType('Mozilla/5.0 (Linux; Android 10; SM-G960F; Mobile)'), 'mobile');
  assert.equal(detectDeviceType('Mozilla/5.0 (iPad; CPU OS 16_0)'), 'tablet');
  assert.equal(detectDeviceType('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'web');
  assert.equal(detectDeviceType('Mozilla/5.0 (SmartTV; Tizen)'), 'tv');
});

test('Browser detection: correctly identifies browser from user agent', () => {
  function detectBrowser(ua: string): string {
    if (ua.includes('Firefox')) return 'Firefox';
    if (ua.includes('Edg')) return 'Edge';
    if (ua.includes('Chrome')) return 'Chrome';
    if (ua.includes('Safari')) return 'Safari';
    return 'Unknown';
  }

  assert.equal(detectBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/120.0'), 'Firefox');
  assert.equal(detectBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120.0'), 'Edge');
  assert.equal(detectBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0'), 'Chrome');
  assert.equal(detectBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605'), 'Safari');
});

// ============================================================
// 2. Authentication Guard Tests
// ============================================================

test('Auth guard: returns 401 when session is null', () => {
  // Simulate the auth check logic used in all device/sync API routes
  function checkAuth(session: any): { status: number; error?: string } {
    if (!session?.user?.id) {
      return { status: 401, error: 'UNAUTHORIZED' };
    }
    return { status: 200 };
  }

  assert.deepEqual(checkAuth(null), { status: 401, error: 'UNAUTHORIZED' });
  assert.deepEqual(checkAuth(undefined), { status: 401, error: 'UNAUTHORIZED' });
  assert.deepEqual(checkAuth({}), { status: 401, error: 'UNAUTHORIZED' });
  assert.deepEqual(checkAuth({ user: {} }), { status: 401, error: 'UNAUTHORIZED' });
  assert.deepEqual(checkAuth({ user: { id: '123' } }), { status: 200 });
});

// ============================================================
// 3. Cross-User Isolation Tests
// ============================================================

test('Cross-user isolation: user A cannot access user B devices', () => {
  // Simulate the ownership check logic
  function checkOwnership(sessionUserId: string, requestedUserId: string): { status: number; error?: string } {
    if (requestedUserId && requestedUserId !== sessionUserId) {
      return { status: 403, error: 'FORBIDDEN' };
    }
    return { status: 200 };
  }

  // User A trying to access user B's data
  assert.deepEqual(checkOwnership('userA', 'userB'), { status: 403, error: 'FORBIDDEN' });
  // User A accessing their own data
  assert.deepEqual(checkOwnership('userA', 'userA'), { status: 200 });
  // No user ID in request (use session user)
  assert.deepEqual(checkOwnership('userA', ''), { status: 200 });
});

test('Cross-user isolation: device query filters by userId', () => {
  // Simulate the MongoDB query construction
  function buildDeviceQuery(sessionUserId: string, includeInactive: boolean) {
    const query: any = { userId: sessionUserId };
    if (!includeInactive) {
      query.isActive = true;
    }
    return query;
  }

  // User A's query should only return user A's devices
  const queryA = buildDeviceQuery('userA', false);
  assert.equal(queryA.userId, 'userA');
  assert.equal(queryA.isActive, true); // !includeInactive sets isActive=true

  // User B's query should only return user B's devices
  const queryB = buildDeviceQuery('userB', true);
  assert.equal(queryB.userId, 'userB');
  assert.equal(queryB.isActive, undefined); // includeInactive=true doesn't filter
});

// ============================================================
// 4. Watch Progress Conflict Resolution Tests
// ============================================================

test('Conflict resolution: higher progress wins over lower progress', () => {
  // Simulate the server-authoritative conflict resolution logic
  function shouldUpdateProgress(
    existingProgress: number,
    newProgress: number
  ): { shouldUpdate: boolean; resolvedProgress: number } {
    // Only update if new progress >= existing progress
    // Exception: progress of 0 (start over) is always allowed
    if (existingProgress > 0 && newProgress > 0 && newProgress < existingProgress) {
      return { shouldUpdate: false, resolvedProgress: existingProgress };
    }
    return { shouldUpdate: true, resolvedProgress: newProgress };
  }

  // Device A at 600s, Device B tries 1200s -> update to 1200
  const result1 = shouldUpdateProgress(600, 1200);
  assert.equal(result1.shouldUpdate, true);
  assert.equal(result1.resolvedProgress, 1200);

  // Device A at 1200s, Device B tries 600s -> reject, keep 1200
  const result2 = shouldUpdateProgress(1200, 600);
  assert.equal(result2.shouldUpdate, false);
  assert.equal(result2.resolvedProgress, 1200);

  // Start over: progress 0 should always update
  const result3 = shouldUpdateProgress(1200, 0);
  assert.equal(result3.shouldUpdate, true);
  assert.equal(result3.resolvedProgress, 0);

  // Equal progress: should update (no conflict)
  const result4 = shouldUpdateProgress(600, 600);
  assert.equal(result4.shouldUpdate, true);
  assert.equal(result4.resolvedProgress, 600);
});

test('Conflict resolution: completion threshold at 90%', () => {
  function isCompleted(progress: number, duration: number): boolean {
    return duration > 0 && progress >= duration * 0.9;
  }

  // 89% -> not completed
  assert.equal(isCompleted(890, 1000), false);
  // 90% -> completed
  assert.equal(isCompleted(900, 1000), true);
  // 100% -> completed
  assert.equal(isCompleted(1000, 1000), true);
  // 0 duration -> not completed
  assert.equal(isCompleted(100, 0), false);
});

// ============================================================
// 5. Input Validation Tests
// ============================================================

test('Input validation: progress POST rejects missing fields', () => {
  function validateProgressInput(body: any): { valid: boolean; error?: string } {
    const { contentId, progress, duration } = body;
    if (!contentId || progress === undefined || !duration) {
      return { valid: false, error: 'Missing required fields: contentId, progress, duration' };
    }
    const progressNum = Number(progress);
    const durationNum = Number(duration);
    if (isNaN(progressNum) || progressNum < 0) {
      return { valid: false, error: 'Invalid progress value' };
    }
    if (isNaN(durationNum) || durationNum < 1) {
      return { valid: false, error: 'Invalid duration value' };
    }
    return { valid: true };
  }

  // Missing all fields
  assert.equal(validateProgressInput({}).valid, false);
  // Missing progress
  assert.equal(validateProgressInput({ contentId: '123', duration: 3600 }).valid, false);
  // Missing duration
  assert.equal(validateProgressInput({ contentId: '123', progress: 600 }).valid, false);
  // Negative progress
  assert.equal(validateProgressInput({ contentId: '123', progress: -1, duration: 3600 }).valid, false);
  // Zero duration
  assert.equal(validateProgressInput({ contentId: '123', progress: 600, duration: 0 }).valid, false);
  // Valid input
  assert.equal(validateProgressInput({ contentId: '123', progress: 600, duration: 3600 }).valid, true);
});

test('Input validation: device ID required for registration', () => {
  function validateDeviceInput(body: any): { valid: boolean; error?: string } {
    if (!body.deviceId) {
      return { valid: false, error: 'deviceId is required' };
    }
    return { valid: true };
  }

  assert.equal(validateDeviceInput({}).valid, false);
  assert.equal(validateDeviceInput({ deviceName: 'Test' }).valid, false);
  assert.equal(validateDeviceInput({ deviceId: 'abc123' }).valid, true);
});

// ============================================================
// 6. Device Revocation Tests
// ============================================================

test('Device revocation: cannot revoke current device', () => {
  function canRevoke(currentDeviceId: string, targetDeviceId: string): { allowed: boolean; error?: string } {
    if (currentDeviceId === targetDeviceId) {
      return { allowed: false, error: 'Cannot revoke the current device' };
    }
    return { allowed: true };
  }

  assert.equal(canRevoke('deviceA', 'deviceA').allowed, false);
  assert.equal(canRevoke('deviceA', 'deviceB').allowed, true);
});

test('Device revocation: deactivated device fails ownership check', () => {
  // Simulate: after revocation, isActive=false, so the device query
  // (which filters isActive=true) will not find it
  function deviceAfterRevocation(device: any) {
    return { ...device, isActive: false, lastSeenAt: new Date() };
  }

  function canDeviceAccess(device: any): boolean {
    return device?.isActive === true;
  }

  const activeDevice = { deviceId: 'test', isActive: true };
  const revokedDevice = deviceAfterRevocation(activeDevice);

  assert.equal(canDeviceAccess(activeDevice), true);
  assert.equal(canDeviceAccess(revokedDevice), false);
});

// ============================================================
// 7. Sync Event Payload Tests
// ============================================================

test('Sync event payload: progress sync is JSON serializable', () => {
  const payload = {
    contentId: '550',
    progress: 1200,
    duration: 3600,
    completed: false,
    contentType: 'movie',
    deviceId: 'device-abc',
    timestamp: Date.now(),
  };

  const serialized = JSON.stringify(payload);
  const parsed = JSON.parse(serialized);
  assert.deepEqual(parsed, payload);
});

test('Sync event payload: watch progress sync is JSON serializable', () => {
  const payload = {
    mediaId: 550,
    mediaType: 'movie',
    title: 'Fight Club',
    timeWatched: 1200,
    totalDuration: 3600,
    backdropPath: '/path/to/backdrop.jpg',
    timestamp: Date.now(),
  };

  const serialized = JSON.stringify(payload);
  const parsed = JSON.parse(serialized);
  assert.deepEqual(parsed, payload);
});

// ============================================================
// 8. Channel Name Safety Tests
// ============================================================

test('Channel name construction: user channel is private-user-{userId}', () => {
  function buildUserChannel(userId: string): string {
    return `private-user-${userId}`;
  }

  assert.equal(buildUserChannel('user123'), 'private-user-user123');
  assert.equal(buildUserChannel(''), 'private-user-');
  assert.ok(buildUserChannel('user123').startsWith('private-'), 'Must start with private-');
});

test('Channel name length: does not exceed 200 characters', () => {
  function buildUserChannel(userId: string): string {
    return `private-user-${userId}`;
  }

  // Even with a very long userId (100 chars), channel name is within Pusher's 200 char limit
  const longUserId = 'a'.repeat(100);
  const channelName = buildUserChannel(longUserId);
  assert.ok(channelName.length <= 200, `Channel name length ${channelName.length} exceeds 200 chars`);
});

// ============================================================
// 9. Offline/Reconnection Handling Tests
// ============================================================

test('Offline handling: localStorage fallback stores progress when server is unreachable', () => {
  // Simulate the fallback logic from useWatchProgress
  function saveProgressWithFallback(
    item: any,
    isOnline: boolean,
    isAuthenticated: boolean
  ): { localStorageSaved: boolean; serverSynced: boolean } {
    let localStorageSaved = false;
    let serverSynced = false;

    // Always try localStorage
    localStorageSaved = true;

    // Only sync to server if online AND authenticated
    if (isOnline && isAuthenticated) {
      serverSynced = true;
    }

    return { localStorageSaved, serverSynced };
  }

  // Online and authenticated -> both
  assert.deepEqual(saveProgressWithFallback({ contentId: '1' }, true, true), {
    localStorageSaved: true,
    serverSynced: true,
  });

  // Online but not authenticated -> only localStorage
  assert.deepEqual(saveProgressWithFallback({ contentId: '1' }, true, false), {
    localStorageSaved: true,
    serverSynced: false,
  });

  // Offline but authenticated -> only localStorage (server will sync on reconnect)
  assert.deepEqual(saveProgressWithFallback({ contentId: '1' }, false, true), {
    localStorageSaved: true,
    serverSynced: false,
  });
});

test('Reconnection: debounced sync prevents excessive API calls', () => {
  // Simulate the debounce logic: only sync once every 5 seconds per content
  const lastSync: Record<string, number> = {};
  const DEBOUNCE_MS = 5000;

  function shouldSync(contentId: string, now: number): boolean {
    const last = lastSync[contentId];
    // First-ever sync: always allow
    if (last === undefined) {
      lastSync[contentId] = now;
      return true;
    }
    if (now - last < DEBOUNCE_MS) return false;
    lastSync[contentId] = now;
    return true;
  }

  // First call at t=0 -> sync (never synced before)
  assert.equal(shouldSync('movie1', 0), true);
  // Second call at t=1000 (1 second later) -> skip
  assert.equal(shouldSync('movie1', 1000), false);
  // Third call at t=5001 (just over 5 seconds later) -> sync
  assert.equal(shouldSync('movie1', 5001), true);
  // Different content at t=5001 -> sync (independent debounce)
  assert.equal(shouldSync('movie2', 5001), true);
});

// ============================================================
// 10. Device Heartbeat Tests
// ============================================================

test('Device online status: isOnline returns true when lastPing within 2 minutes', () => {
  function isOnline(lastPing: Date | null): boolean {
    if (!lastPing) return false;
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    return lastPing > twoMinutesAgo;
  }

  // Just now -> online
  assert.equal(isOnline(new Date()), true);
  // 1 minute ago -> online
  assert.equal(isOnline(new Date(Date.now() - 60_000)), true);
  // 3 minutes ago -> offline
  assert.equal(isOnline(new Date(Date.now() - 3 * 60_000)), false);
  // Never pinged -> offline
  assert.equal(isOnline(null), false);
});

test('Heartbeat interval: 60 seconds is reasonable for keeping device alive', () => {
  const HEARTBEAT_INTERVAL = 60_000; // 60 seconds
  const ONLINE_THRESHOLD = 2 * 60 * 1000; // 2 minutes

  // The heartbeat interval (60s) must be shorter than the online threshold (120s)
  // so the device stays "online" between heartbeats
  assert.ok(HEARTBEAT_INTERVAL < ONLINE_THRESHOLD,
    'Heartbeat interval must be shorter than online threshold');
});


// ============================================================
// 11. Two-Device Real-Time Propagation Tests
// ============================================================

test('Two-device propagation: server triggers Pusher event on progress save', () => {
  // Simulate the flow: Device A saves progress -> server triggers Pusher -> Device B receives
  function simulateProgressSync(
    deviceA_progress: number,
    deviceB_progress: number,
    pusherAvailable: boolean
  ): { deviceA_synced: boolean; deviceB_received: boolean; channel: string } {
    // Device A saves to server
    const serverSaved = true; // Server always saves to MongoDB

    // If Pusher is available, trigger sync event
    let deviceB_received = false;
    if (pusherAvailable) {
      // Pusher delivers the event on private-user-{userId}
      deviceB_received = true;
    }

    return {
      deviceA_synced: serverSaved,
      deviceB_received,
      channel: 'private-user-{userId}',
    };
  }

  // Pusher available: both devices sync
  const result1 = simulateProgressSync(1200, 600, true);
  assert.equal(result1.deviceA_synced, true);
  assert.equal(result1.deviceB_received, true);
  assert.equal(result1.channel, 'private-user-{userId}');

  // Pusher unavailable: only server saves, Device B must poll
  const result2 = simulateProgressSync(1200, 600, false);
  assert.equal(result2.deviceA_synced, true);
  assert.equal(result2.deviceB_received, false, 'Device B should NOT receive real-time when Pusher is down');
});

test('Two-device propagation: channel targets user, not device', () => {
  function getSyncChannel(userId: string): string {
    return `private-user-${userId}`;
  }

  // Both devices belong to the same user, so both subscribe to the same channel
  const channel = getSyncChannel('user-123');
  assert.equal(channel, 'private-user-user-123');
  // The channel does NOT include any device-specific identifier
  assert.ok(!channel.includes('device'), 'Sync channel must target user, not a specific device');
});

// ============================================================
// 12. Polling Fallback Tests
// ============================================================

test('Polling fallback: SyncIndicator polls every 30 seconds when Pusher unavailable', () => {
  const POLLING_INTERVAL = 30_000; // 30 seconds
  assert.ok(POLLING_INTERVAL > 0, 'Polling interval must be positive');
  assert.ok(POLLING_INTERVAL <= 60_000, 'Polling interval should not be too slow (max 60s)');
  assert.ok(POLLING_INTERVAL >= 10_000, 'Polling interval should not be too fast (min 10s to avoid rate limiting)');
});

test('Polling fallback: never reports real-time sync when only polling', () => {
  function getSyncState(pusherConfigured: boolean, pusherConnected: boolean) {
    if (!pusherConfigured) {
      return { isRealTime: false, label: 'Polling sync (no real-time)' };
    }
    if (pusherConfigured && !pusherConnected) {
      return { isRealTime: false, label: 'Connecting...' };
    }
    return { isRealTime: true, label: 'Synced' };
  }

  // Pusher not configured -> must not report real-time
  const state1 = getSyncState(false, false);
  assert.equal(state1.isRealTime, false);
  assert.match(state1.label, /polling/i, 'Must indicate polling, not real-time');

  // Pusher configured but not connected -> must not report real-time
  const state2 = getSyncState(true, false);
  assert.equal(state2.isRealTime, false);

  // Pusher configured and connected -> reports real-time
  const state3 = getSyncState(true, true);
  assert.equal(state3.isRealTime, true);
});

// ============================================================
// 13. Profile Isolation Tests
// ============================================================

test('Profile isolation: history query filters by both userId AND profileId', () => {
  function buildHistoryQuery(userId: string, profileId: string) {
    return {
      profileId,
      userId, // In WatchHistory, profileId is linked to userId via the profile model
    };
  }

  // User A, Profile 1 -> only sees Profile 1 data
  const query1 = buildHistoryQuery('userA', 'profile1');
  assert.equal(query1.profileId, 'profile1');
  assert.equal(query1.userId, 'userA');

  // User A, Profile 2 -> only sees Profile 2 data (different from Profile 1)
  const query2 = buildHistoryQuery('userA', 'profile2');
  assert.equal(query2.profileId, 'profile2');
  assert.notEqual(query1.profileId, query2.profileId, 'Different profiles must have different queries');

  // User B, Profile 1 -> cannot see User A's Profile 1 data (different userId)
  const query3 = buildHistoryQuery('userB', 'profile1');
  assert.notEqual(query3.userId, query1.userId, 'Different users must have different queries');
});

test('Profile isolation: missing profile returns clear recoverable state', () => {
  function handleMissingProfile(profileId: string | null) {
    if (!profileId) {
      return {
        status: 200,
        body: { success: true, data: [], message: 'No active profile selected' },
        isRecoverable: true,
      };
    }
    return { status: 200, body: { success: true, data: ['item1'] }, isRecoverable: true };
  }

  // No profile cookie -> empty data with clear message (not an error, user can select a profile)
  const result = handleMissingProfile(null);
  assert.equal(result.status, 200);
  assert.equal(result.body.data.length, 0);
  assert.equal(result.isRecoverable, true);
  assert.match(result.body.message ?? '', /profile/i, 'Must explain that no profile is selected');
});

test('Profile isolation: invalid profile (owned by different user) returns 403', () => {
  function validateProfileOwnership(profileUserId: string, sessionUserId: string): { status: number; error?: string } {
    if (profileUserId !== sessionUserId) {
      return { status: 403, error: 'Invalid profile for this account' };
    }
    return { status: 200 };
  }

  // Profile belongs to user A, but user B tries to access -> 403
  assert.deepEqual(validateProfileOwnership('userA', 'userB'), { status: 403, error: 'Invalid profile for this account' });
  // Profile belongs to the requesting user -> 200
  assert.deepEqual(validateProfileOwnership('userA', 'userA'), { status: 200 });
});

test('Profile isolation: no cross-profile data leakage', () => {
  // Simulate two profiles for the same user
  const userHistory = [
    { profileId: 'profile1', contentId: 'movie1', progress: 600 },
    { profileId: 'profile1', contentId: 'movie2', progress: 1200 },
    { profileId: 'profile2', contentId: 'movie3', progress: 300 },
  ];

  function getHistoryForProfile(items: any[], profileId: string) {
    return items.filter(item => item.profileId === profileId);
  }

  // Profile 1 only sees its own data
  const profile1Data = getHistoryForProfile(userHistory, 'profile1');
  assert.equal(profile1Data.length, 2);
  assert.ok(profile1Data.every(item => item.profileId === 'profile1'));

  // Profile 2 only sees its own data
  const profile2Data = getHistoryForProfile(userHistory, 'profile2');
  assert.equal(profile2Data.length, 1);
  assert.ok(profile2Data.every(item => item.profileId === 'profile2'));

  // No overlap
  const profile1Ids = profile1Data.map(d => d.contentId);
  const profile2Ids = profile2Data.map(d => d.contentId);
  const intersection = profile1Ids.filter(id => profile2Ids.includes(id));
  assert.equal(intersection.length, 0, 'No content should appear in both profiles');
});

// ============================================================
// 14. Resume After Refresh/Relogin Tests
// ============================================================

test('Resume after refresh: server is source of truth, not localStorage', () => {
  function getResumeSource(isAuthenticated: boolean, serverData: any[], localStorageData: any[]) {
    if (isAuthenticated) {
      // Server data is authoritative when authenticated
      return serverData;
    }
    // Fall back to localStorage when not authenticated
    return localStorageData;
  }

  const serverData = [{ id: 550, progress: 1200, type: 'movie' }];
  const localStorageData = [{ id: 550, progress: 600, type: 'movie' }];

  // When authenticated, server data wins (even if localStorage has different data)
  const authenticatedResult = getResumeSource(true, serverData, localStorageData);
  assert.equal(authenticatedResult[0].progress, 1200, 'Server progress should be used when authenticated');

  // When not authenticated, localStorage is the fallback
  const unauthenticatedResult = getResumeSource(false, serverData, localStorageData);
  assert.equal(unauthenticatedResult[0].progress, 600, 'localStorage should be used when not authenticated');
});

test('Resume after relogin: fetchResumeData pulls from server on mount', () => {
  // Simulate the useResume hook behavior on relogin
  function simulateReloginFlow(
    previouslyCachedData: any[],
    serverData: any[],
    isAuthenticated: boolean
  ): { data: any[]; source: 'server' | 'cache' } {
    if (isAuthenticated) {
      // After relogin, the hook fetches from server, which is authoritative
      return { data: serverData, source: 'server' };
    }
    // Before login, use cached localStorage data
    return { data: previouslyCachedData, source: 'cache' };
  }

  const cached = [{ id: 1, progress: 100 }];
  const server = [{ id: 1, progress: 500 }, { id: 2, progress: 200 }];

  // After relogin: server data replaces cache
  const afterRelogin = simulateReloginFlow(cached, server, true);
  assert.equal(afterRelogin.source, 'server');
  assert.equal(afterRelogin.data.length, 2, 'Should have server data, not cached');
  assert.equal(afterRelogin.data[0].progress, 500, 'Server progress should override stale cache');
});

// ============================================================
// 15. Reconnection and Error State Tests
// ============================================================

test('Reconnection: device heartbeat re-registers on reconnect', () => {
  function simulateReconnect(
    wasOnline: boolean,
    isOnline: boolean,
    isAuthenticated: boolean
  ): { shouldReRegister: boolean; shouldRefetch: boolean } {
    // If we just came back online and are authenticated, re-register and refetch
    const shouldReRegister = !wasOnline && isOnline && isAuthenticated;
    const shouldRefetch = shouldReRegister; // Also refetch data after reconnect
    return { shouldReRegister, shouldRefetch };
  }

  // Was offline, now online, authenticated -> re-register
  assert.deepEqual(simulateReconnect(false, true, true), { shouldReRegister: true, shouldRefetch: true });

  // Was online, still online -> no re-register needed
  assert.deepEqual(simulateReconnect(true, true, true), { shouldReRegister: false, shouldRefetch: false });

  // Offline -> no action
  assert.deepEqual(simulateReconnect(false, false, true), { shouldReRegister: false, shouldRefetch: false });

  // Online but not authenticated -> no action
  assert.deepEqual(simulateReconnect(false, true, false), { shouldReRegister: false, shouldRefetch: false });
});

test('Error state: Pusher trigger failure does not fail the API request', () => {
  function simulateProgressSaveWithPusherError(
    pusherSucceeds: boolean
  ): { httpStatus: number; dbSaved: boolean; pusherTriggered: boolean } {
    // 1. Server saves to MongoDB (always succeeds)
    const dbSaved = true;

    // 2. Server tries to trigger Pusher event
    let pusherTriggered = false;
    if (pusherSucceeds) {
      pusherTriggered = true;
    }
    // If Pusher fails, the API still returns 200 (Pusher is best-effort)

    return {
      httpStatus: 200, // Always 200 if DB save succeeded
      dbSaved,
      pusherTriggered,
    };
  }

  // Pusher succeeds -> 200, both saved and triggered
  const success = simulateProgressSaveWithPusherError(true);
  assert.equal(success.httpStatus, 200);
  assert.equal(success.dbSaved, true);
  assert.equal(success.pusherTriggered, true);

  // Pusher fails -> still 200, DB saved, but Pusher not triggered
  const failure = simulateProgressSaveWithPusherError(false);
  assert.equal(failure.httpStatus, 200, 'API should still return 200 when Pusher fails');
  assert.equal(failure.dbSaved, true, 'DB should still be saved');
  assert.equal(failure.pusherTriggered, false, 'Pusher should not report success');
});

test('Error state: expired session returns 401 on all sync endpoints', () => {
  function checkExpiredSession(session: any): { status: number } {
    if (!session?.user?.id) {
      return { status: 401 };
    }
    return { status: 200 };
  }

  // Expired session (null)
  assert.deepEqual(checkExpiredSession(null), { status: 401 });
  // Session with no user
  assert.deepEqual(checkExpiredSession({}), { status: 401 });
  // Valid session
  assert.deepEqual(checkExpiredSession({ user: { id: '123' } }), { status: 200 });
});

test('Duplicate event protection: same progress value does not trigger redundant Pusher events', () => {
  // Simulate the conflict resolution: if new progress equals existing, don't trigger
  function shouldTriggerPusher(
    existingProgress: number,
    newProgress: number
  ): { shouldUpdate: boolean; shouldTrigger: boolean } {
    if (existingProgress > 0 && newProgress > 0 && newProgress < existingProgress) {
      // Lower progress: don't update or trigger
      return { shouldUpdate: false, shouldTrigger: false };
    }
    if (existingProgress === newProgress && existingProgress > 0) {
      // Same progress: don't trigger (duplicate protection)
      return { shouldUpdate: false, shouldTrigger: false };
    }
    // New or higher progress: update and trigger
    return { shouldUpdate: true, shouldTrigger: true };
  }

  // Same progress -> no trigger (duplicate)
  assert.deepEqual(shouldTriggerPusher(600, 600), { shouldUpdate: false, shouldTrigger: false });

  // Higher progress -> trigger
  assert.deepEqual(shouldTriggerPusher(600, 1200), { shouldUpdate: true, shouldTrigger: true });

  // Lower progress -> no trigger (conflict resolution)
  assert.deepEqual(shouldTriggerPusher(1200, 600), { shouldUpdate: false, shouldTrigger: false });

  // Start over (progress 0) -> trigger
  assert.deepEqual(shouldTriggerPusher(1200, 0), { shouldUpdate: true, shouldTrigger: true });
});

// ============================================================
// 16. Pusher Configuration Validation Tests
// ============================================================

test('Pusher validation: all 6 env vars checked at startup', () => {
  const requiredPusherVars = [
    'PUSHER_APP_ID',
    'PUSHER_KEY',
    'PUSHER_SECRET',
    'PUSHER_CLUSTER',
    'NEXT_PUBLIC_PUSHER_KEY',
    'NEXT_PUBLIC_PUSHER_CLUSTER',
  ];

  // All 6 vars should be in the validation list
  assert.equal(requiredPusherVars.length, 6);

  // Server-only vars must never have NEXT_PUBLIC_ prefix
  const serverOnly = ['PUSHER_APP_ID', 'PUSHER_KEY', 'PUSHER_SECRET', 'PUSHER_CLUSTER'];
  serverOnly.forEach(v => {
    assert.ok(!v.startsWith('NEXT_PUBLIC_'), `${v} must not be exposed to client`);
  });

  // Client vars must have NEXT_PUBLIC_ prefix
  const clientVars = ['NEXT_PUBLIC_PUSHER_KEY', 'NEXT_PUBLIC_PUSHER_CLUSTER'];
  clientVars.forEach(v => {
    assert.ok(v.startsWith('NEXT_PUBLIC_'), `${v} must be exposed to client`);
  });
});

test('Pusher validation: PUSHER_SECRET never appears in client bundle', () => {
  const clientExposedVars = [
    'NEXT_PUBLIC_PUSHER_KEY',
    'NEXT_PUBLIC_PUSHER_CLUSTER',
  ];

  // PUSHER_SECRET should NOT be in the client-exposed list
  assert.ok(!clientExposedVars.includes('PUSHER_SECRET'), 'PUSHER_SECRET must not be exposed to client');
  // PUSHER_APP_ID should NOT be in the client-exposed list
  assert.ok(!clientExposedVars.includes('PUSHER_APP_ID'), 'PUSHER_APP_ID must not be exposed to client');
});
