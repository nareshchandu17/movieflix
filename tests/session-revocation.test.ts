/**
 * @file session-revocation.test.ts
 * @description End-to-end security tests for persistent JWT session identity,
 * centralized fail-closed validation, global sign-out, individual device revocation,
 * NextAuth callbacks, and proxy enforcement.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';

process.env.CSRF_SECRET = process.env.CSRF_SECRET || 'test-csrf-secret-for-unit-tests';
process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'test-nextauth-secret';
process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'dummy-google-id';
process.env.GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || 'dummy-google-secret';

const req = createRequire(import.meta.url);

// ─────────────────────────────────────────────────────────────
// Isolated in-memory store
// ─────────────────────────────────────────────────────────────
const USER_A_ID = new mongoose.Types.ObjectId();
const USER_B_ID = new mongoose.Types.ObjectId();

let currentSession: any = null;
let shouldFailDb = false;

const users = new Map<string, any>();
const sessions = new Map<string, any>();
const devices = new Map<string, any>();
const userDevices = new Map<string, any>();
const loginActivities = new Map<string, any>();

function resetStore() {
  shouldFailDb = false;
  currentSession = null;
  users.clear();
  sessions.clear();
  devices.clear();
  userDevices.clear();
  loginActivities.clear();

  users.set(USER_A_ID.toString(), {
    _id: USER_A_ID,
    email: 'alice@example.com',
    name: 'Alice',
    role: 'user',
    onboardingCompleted: true,
    isActive: true,
    sessionVersion: 1,
  });

  users.set(USER_B_ID.toString(), {
    _id: USER_B_ID,
    email: 'bob@example.com',
    name: 'Bob',
    role: 'user',
    onboardingCompleted: true,
    isActive: true,
    sessionVersion: 1,
  });
}

function assertDbUp() {
  if (shouldFailDb) {
    throw new Error('Simulated MongoDB outage');
  }
}

function clone<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (value instanceof mongoose.Types.ObjectId) return value as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = clone(v);
    return out as T;
  }
  return value;
}

function matchFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    const dv = doc[k];
    if (v && typeof v === 'object' && '$exists' in v) {
      const exists = dv !== undefined;
      if (exists !== v.$exists) return false;
      continue;
    }
    if (v && typeof v === 'object' && '$ne' in v) {
      if (dv instanceof mongoose.Types.ObjectId || v.$ne instanceof mongoose.Types.ObjectId) {
        if (String(dv) === String(v.$ne)) return false;
      } else if (dv === v.$ne) {
        return false;
      }
      continue;
    }
    if (v && typeof v === 'object' && '$gt' in v) {
      if (dv == null || !(dv > v.$gt)) return false;
      continue;
    }
    if (dv instanceof mongoose.Types.ObjectId || v instanceof mongoose.Types.ObjectId) {
      if (String(dv) !== String(v)) return false;
    } else if (dv !== v) {
      return false;
    }
  }
  return true;
}

function applyUpdate(doc: any, update: any) {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) doc[k] = v;
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      doc[k] = (typeof doc[k] === 'number' ? doc[k] : 1) + (v as number);
    }
  }
}

function makeQuery(doc: any) {
  const q: any = {
    select() {
      return q;
    },
    lean() {
      return Promise.resolve(clone(doc));
    },
    then(resolve: any, reject: any) {
      return Promise.resolve(doc).then(resolve, reject);
    },
  };
  return q;
}

function createMapModel(map: Map<string, any>, extras: Record<string, any> = {}) {
  return {
    findOne(filter: Record<string, any>) {
      assertDbUp();
      const found = Array.from(map.values()).find((d) => matchFilter(d, filter)) || null;
      return makeQuery(found);
    },
    findById(id: any) {
      assertDbUp();
      const found = map.get(String(id)) || null;
      return makeQuery(found);
    },
    async create(doc: any) {
      assertDbUp();
      const _id = doc._id || new mongoose.Types.ObjectId();
      const stored = { ...clone(doc), _id };
      map.set(_id.toString(), stored);
      return stored;
    },
    findByIdAndUpdate(id: any, update: any) {
      assertDbUp();
      const existing = map.get(String(id));
      if (!existing) return makeQuery(null);
      applyUpdate(existing, update);
      return makeQuery(existing);
    },
    async updateOne(filter: Record<string, any>, update: any) {
      assertDbUp();
      for (const d of map.values()) {
        if (matchFilter(d, filter)) {
          applyUpdate(d, update);
          return { modifiedCount: 1 };
        }
      }
      return { modifiedCount: 0 };
    },
    async updateMany(filter: Record<string, any>, update: any) {
      assertDbUp();
      let count = 0;
      for (const d of map.values()) {
        if (matchFilter(d, filter)) {
          applyUpdate(d, update);
          count++;
        }
      }
      return { modifiedCount: count };
    },
    findOneAndUpdate(filter: Record<string, any>, update: any) {
      assertDbUp();
      const found = Array.from(map.values()).find((d) => matchFilter(d, filter)) || null;
      if (found) applyUpdate(found, update);
      return makeQuery(found);
    },
    async findOneAndDelete(filter: Record<string, any>) {
      assertDbUp();
      for (const [k, d] of map.entries()) {
        if (matchFilter(d, filter)) {
          map.delete(k);
          return d;
        }
      }
      return null;
    },
    ...extras,
  };
}

function stubModule(resolvedPath: string, exportsObj: any) {
  req.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports: { __esModule: true, ...exportsObj },
  } as any;
}

stubModule(req.resolve('next-auth'), {
  getServerSession: async () => currentSession,
  default: () => () => {},
});

stubModule(req.resolve('../lib/db'), {
  default: async () => assertDbUp(),
  connectDB: async () => assertDbUp(),
});

stubModule(req.resolve('../features/authentication/models/User'), {
  default: createMapModel(users),
});

stubModule(req.resolve('../features/authentication/models/SessionRecord'), {
  default: createMapModel(sessions),
});

stubModule(req.resolve('../features/authentication/models/Device'), {
  default: createMapModel(devices, {
    async deactivateDevice(userId: string, deviceId: string) {
      assertDbUp();
      for (const d of devices.values()) {
        if (String(d.userId) === String(userId) && d.deviceId === deviceId && d.isActive) {
          d.isActive = false;
          d.lastSeenAt = new Date();
          return d;
        }
      }
      return null;
    },
  }),
});

stubModule(req.resolve('../features/authentication/models/UserDevice'), {
  UserDevice: createMapModel(userDevices),
});

stubModule(req.resolve('../features/authentication/models/LoginActivity'), {
  default: createMapModel(loginActivities),
});

stubModule(req.resolve('../features/history/models/Collection'), {
  default: createMapModel(new Map()),
});

stubModule(req.resolve('../lib/services/NotificationService'), {
  NotificationService: {
    sendSecurityAlert: async () => {},
  },
});

const sessionService = req('../features/authentication/services/session');
const authMod = req('../features/authentication/services/auth');
const signoutAllRoute = req('../app/api/account/signout-all/route');
const deviceLogoutRoute = req('../app/api/devices/logout/route');

// ─────────────────────────────────────────────────────────────
// 1. Core validateSession checks
// ─────────────────────────────────────────────────────────────
test('valid session passes validation', async () => {
  resetStore();
  const record = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
    deviceId: 'device-a1',
  });

  const res = await sessionService.validateSession({
    userId: USER_A_ID.toString(),
    sessionId: record.sessionId,
    sessionVersion: 1,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  assert.equal(res.valid, true);
  const activity = Array.from(loginActivities.values()).find((entry) => entry.sessionId === record.sessionId);
  assert.ok(activity, "new sessions should create a login activity record");
  assert.equal(activity.userId.toString(), USER_A_ID.toString());
  assert.equal(activity.deviceId, "device-a1");
  assert.equal(activity.isActive, true);
});

test('validateSession rejects expired JWT, missing sessionId, missing record, revoked record, mismatched user, inactive/deleted user, old version', async () => {
  resetStore();
  const recA = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
  });

  // Expired JWT
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: recA.sessionId,
        sessionVersion: 1,
        exp: Math.floor(Date.now() / 1000) - 60,
      })
    ).valid,
    false
  );

  // Missing sessionId
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionVersion: 1,
      })
    ).valid,
    false
  );

  // Missing SessionRecord
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: 'nonexistent-session-id',
        sessionVersion: 1,
      })
    ).valid,
    false
  );

  // Mismatched userId (User B presenting User A's sessionId)
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_B_ID.toString(),
        sessionId: recA.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );

  // Old sessionVersion
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: recA.sessionId,
        sessionVersion: 0,
      })
    ).valid,
    false
  );

  // Inactive user
  users.get(USER_A_ID.toString()).isActive = false;
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: recA.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );

  // Deleted user
  users.delete(USER_A_ID.toString());
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: recA.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );
});

// ─────────────────────────────────────────────────────────────
// 2. Global sign-out invalidates ALL sessions & allows fresh login
// ─────────────────────────────────────────────────────────────
test('global sign-out revokes all active sessions atomically, rejects replay, allows new login', async () => {
  resetStore();
  const s1 = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
  });
  const s2 = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
  });
  await loginActivities.set('la1', {
    _id: 'la1',
    userId: USER_A_ID,
    isActive: true,
  });

  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };
  const res = await signoutAllRoute.DELETE();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.revokedSessions, 2);

  // Both old JWTs must be rejected
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: s1.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: s2.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );

  // User version incremented to 2
  assert.equal(users.get(USER_A_ID.toString()).sessionVersion, 2);
  assert.equal(loginActivities.get('la1').isActive, false);

  // Normal login after revocation creates a fresh valid session at version 2
  const fresh = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 2,
  });
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: fresh.sessionId,
        sessionVersion: 2,
      })
    ).valid,
    true
  );

  // Replaying old s1 still rejected even after fresh login
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: s1.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );
});

// ─────────────────────────────────────────────────────────────
// 3. Individual device revocation affects ONLY targeted session
// ─────────────────────────────────────────────────────────────
test('individual device revocation revokes only targeted session and blocks cross-user revocation', async () => {
  resetStore();
  const dev1 = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
    deviceId: 'dev-a1',
  });
  const dev2 = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
    deviceId: 'dev-a2',
  });
  const devB = await sessionService.createSessionRecord({
    userId: USER_B_ID.toString(),
    sessionVersion: 1,
    deviceId: 'dev-b1',
  });

  // User A attempts to revoke User B's device -> 404 denied
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };
  const crossRes = await deviceLogoutRoute.POST(
    new NextRequest('http://localhost/api/devices/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev-b1' }),
    })
  );
  assert.equal(crossRes.status, 404);
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_B_ID.toString(),
        sessionId: devB.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    true
  );

  // User A revokes dev-a1 -> dev-a1 rejected, dev-a2 remains valid
  const okRes = await deviceLogoutRoute.POST(
    new NextRequest('http://localhost/api/devices/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev-a1' }),
    })
  );
  assert.equal(okRes.status, 200);
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: dev1.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: dev2.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    true
  );
});

// ─────────────────────────────────────────────────────────────
// 4. NextAuth jwt/session callbacks enforce revocation on refresh
// ─────────────────────────────────────────────────────────────
test('NextAuth jwt/session callbacks issue persistent sessionId, reject after revocation, and cannot restore on refresh', async () => {
  resetStore();

  // Initial login
  const issuedToken = await authMod.authOptions.callbacks.jwt({
    token: {},
    user: { id: USER_A_ID.toString(), email: 'alice@example.com' },
  });
  assert.ok(issuedToken.sessionId);
  assert.equal(issuedToken.sessionVersion, 1);
  assert.equal(issuedToken.revoked, false);

  // Normal refresh preserves sessionId
  const refreshed = await authMod.authOptions.callbacks.jwt({
    token: { ...issuedToken },
  });
  assert.equal(refreshed.sessionId, issuedToken.sessionId);
  assert.equal(refreshed.revoked, false);

  // Session callback exposes user.id without leaking internal sessionId/sessionVersion
  const validSession = await authMod.authOptions.callbacks.session({
    session: { user: {}, expires: '2099-01-01' },
    token: refreshed,
  });
  assert.equal(validSession.user.id, USER_A_ID.toString());
  assert.equal(validSession.user.sessionId, undefined);
  assert.equal(validSession.user.sessionVersion, undefined);

  // Revoke globally
  await sessionService.revokeAllUserSessions(USER_A_ID.toString());

  // Refresh after revocation -> marked revoked, cannot restore access
  const postRevokeToken = await authMod.authOptions.callbacks.jwt({
    token: { ...issuedToken },
  });
  assert.equal(postRevokeToken.revoked, true);
  assert.equal(postRevokeToken.id, '');

  const postRevokeSession = await authMod.authOptions.callbacks.session({
    session: { user: {}, expires: '2099-01-01' },
    token: postRevokeToken,
  });
  assert.equal(postRevokeSession.user, undefined);
});

// ─────────────────────────────────────────────────────────────
// 5. Database failure fails closed
// ─────────────────────────────────────────────────────────────
test('database unavailability fails closed during validation', async () => {
  resetStore();
  const record = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
  });

  shouldFailDb = true;
  const res = await sessionService.validateSession({
    userId: USER_A_ID.toString(),
    sessionId: record.sessionId,
    sessionVersion: 1,
  });
  assert.equal(res.valid, false);
  assert.equal(res.reason, 'db_error');
});

// ─────────────────────────────────────────────────────────────
// 6. Global sign-out rejects unauthenticated caller
// ─────────────────────────────────────────────────────────────
test('signout-all and device logout reject unauthenticated requests with 401', async () => {
  resetStore();
  assert.equal((await signoutAllRoute.DELETE()).status, 401);
  assert.equal(
    (
      await deviceLogoutRoute.POST(
        new NextRequest('http://localhost/api/devices/logout', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deviceId: 'dev-a1' }),
        })
      )
    ).status,
    401
  );
});

// ─────────────────────────────────────────────────────────────
// 7. Device-to-session binding enables full JWT revocation
// ─────────────────────────────────────────────────────────────
test('bindDeviceToSession binds an unbound session and device revocation invalidates its JWT', async () => {
  resetStore();

  // Session created without deviceId initially (deviceId: null)
  const record = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
    deviceId: null,
  });
  assert.equal(record.deviceId, null);

  // Invalid deviceId rejected by sanitizer
  assert.equal(sessionService.sanitizeDeviceId('bad device/id!'), null);

  // Cross-user bind MUST NOT attach User B's device to User A's session
  const crossBind = await sessionService.bindDeviceToSession({
    userId: USER_B_ID.toString(),
    sessionId: record.sessionId,
    deviceId: 'dev-spoof',
  });
  assert.equal(crossBind, null);
  assert.equal(sessions.get(record._id.toString()).deviceId, null);

  // Same-user bind succeeds
  const bound = await sessionService.bindDeviceToSession({
    userId: USER_A_ID.toString(),
    sessionId: record.sessionId,
    deviceId: 'dev-bound-1',
  });
  assert.ok(bound);
  assert.equal(bound.deviceId, 'dev-bound-1');

  // Revoking the device now invalidates the corresponding JWT session
  const rev = await sessionService.revokeDeviceSession({
    userId: USER_A_ID.toString(),
    deviceId: 'dev-bound-1',
  });
  assert.equal(rev.revoked, true);
  assert.equal(rev.revokedSessions, 1);

  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: record.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );
});

// ─────────────────────────────────────────────────────────────
// 8. Normal sign-out revokes the specific SessionRecord
// ─────────────────────────────────────────────────────────────
test('NextAuth events.signOut revokes only the signed-out SessionRecord and blocks stolen JWT replay', async () => {
  resetStore();

  const s1 = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
  });
  const s2 = await sessionService.createSessionRecord({
    userId: USER_A_ID.toString(),
    sessionVersion: 1,
  });

  // Cross-user token cannot revoke User A's session
  await authMod.authOptions.events.signOut({
    token: { id: USER_B_ID.toString(), sessionId: s1.sessionId },
  });
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: s1.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    true
  );

  // Normal sign-out of s1 revokes s1 (with reason: 'signout') and leaves s2 active
  await authMod.authOptions.events.signOut({
    token: { id: USER_A_ID.toString(), sessionId: s1.sessionId },
  });
  assert.equal(sessions.get(s1._id.toString()).status, 'revoked');
  assert.equal(sessions.get(s1._id.toString()).revokedReason, 'signout');
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: s1.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    false
  );
  assert.equal(
    (
      await sessionService.validateSession({
        userId: USER_A_ID.toString(),
        sessionId: s2.sessionId,
        sessionVersion: 1,
      })
    ).valid,
    true
  );
});
