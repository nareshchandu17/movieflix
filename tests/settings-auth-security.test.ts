/**
 * @file settings-auth-security.test.ts
 * @description Automated security tests for:
 *   - app/api/settings/route.ts (GET, PUT, DELETE)
 *   - app/api/account-mongoose/route.ts (GET, PUT, POST, DELETE)
 *   - lib/csrf.ts (CSRF validation for state-changing requests)
 *
 * Uses node:test + in-memory Mongoose/NextAuth stubs via require.cache
 * so every assertion exercises the REAL route handler code with isolated users.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';

process.env.CSRF_SECRET = process.env.CSRF_SECRET || 'test-csrf-secret-for-unit-tests';

const req = createRequire(import.meta.url);

// ─────────────────────────────────────────────────────────────
// Isolated in-memory test store
// ─────────────────────────────────────────────────────────────
const USER_A_ID = new mongoose.Types.ObjectId();
const USER_B_ID = new mongoose.Types.ObjectId();
const INACTIVE_USER_ID = new mongoose.Types.ObjectId();

let currentSession: any = null;
let shouldFailDb = false;

const users = new Map<string, any>();
const accountSettings = new Map<string, any>();
const subscriptions = new Map<string, any>();
const paymentMethods = new Map<string, any>();
const profiles = new Map<string, any>();
const devices = new Map<string, any>();
const notificationPrefs = new Map<string, any>();

function resetStore() {
  shouldFailDb = false;
  currentSession = null;
  users.clear();
  accountSettings.clear();
  subscriptions.clear();
  paymentMethods.clear();
  profiles.clear();
  devices.clear();
  notificationPrefs.clear();

  users.set(USER_A_ID.toString(), {
    _id: USER_A_ID,
    email: 'alice@example.com',
    name: 'Alice Wonder',
    firstName: 'Alice',
    lastName: 'Wonder',
    phone: '+1 555 000 0001',
    avatar: '',
    language: 'en',
    subscription: 'basic',
    subscriptionStatus: 'active',
    twoFactorEnabled: false,
    isActive: true,
    isVerified: true,
    memberSince: new Date('2025-01-01'),
    settings: {},
  });

  users.set(USER_B_ID.toString(), {
    _id: USER_B_ID,
    email: 'bob@example.com',
    name: 'Bob Builder',
    firstName: 'Bob',
    lastName: 'Builder',
    phone: '+1 555 000 0002',
    avatar: '',
    language: 'es',
    subscription: 'premium',
    subscriptionStatus: 'active',
    twoFactorEnabled: true,
    isActive: true,
    isVerified: true,
    memberSince: new Date('2025-02-01'),
    settings: {
      privacy: {
        profileVisibility: 'private',
        watchHistoryVisibility: false,
        dataCollection: false,
      },
      appearance: {
        theme: 'light',
        subtitles: false,
        quality: 'ultra',
      },
    },
  });

  users.set(INACTIVE_USER_ID.toString(), {
    _id: INACTIVE_USER_ID,
    email: 'inactive@example.com',
    name: 'Inactive User',
    firstName: 'Inactive',
    lastName: 'User',
    isActive: false,
    isVerified: false,
    settings: {},
  });

  subscriptions.set(USER_B_ID.toString(), {
    _id: new mongoose.Types.ObjectId(),
    userId: USER_B_ID.toString(),
    planId: 'premium',
    status: 'active',
    cancelAtPeriodEnd: false,
  });

  const pmBId = new mongoose.Types.ObjectId();
  paymentMethods.set(pmBId.toString(), {
    _id: pmBId,
    userId: USER_B_ID.toString(),
    type: 'card',
    brand: 'Visa',
    last4: '4242',
    expiry: '12/28',
    isDefault: true,
  });

  const profBId = new mongoose.Types.ObjectId();
  profiles.set(profBId.toString(), {
    _id: profBId,
    profileId: 'bob-profile-1',
    userId: USER_B_ID.toString(),
    name: 'Bob Main',
    avatarId: 'avatar-1',
    isKids: false,
    pin: '$2a$12$hashedsecret',
  });

  const devBId = new mongoose.Types.ObjectId();
  devices.set(devBId.toString(), {
    _id: devBId,
    deviceId: 'bob-device-1',
    userId: USER_B_ID,
    deviceName: 'Bob TV',
    deviceType: 'tv',
  });
}

// Helper for dot-notation $set
function applyDotSet(target: Record<string, any>, setObj: Record<string, any>) {
  for (const [path, value] of Object.entries(setObj)) {
    const parts = path.split('.');
    let cursor = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!cursor[part] || typeof cursor[part] !== 'object') {
        cursor[part] = {};
      }
      cursor = cursor[part];
    }
    cursor[parts[parts.length - 1]] = value;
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

function makeQuery(doc: any) {
  const q: any = {
    select(fields: string) {
      if (doc && typeof fields === 'string') {
        const parts = fields.split(/\s+/).filter(Boolean);
        const isExclude = parts.every((p) => p.startsWith('-'));
        if (isExclude && !Array.isArray(doc)) {
          const copy = clone(doc);
          for (const p of parts) delete copy[p.slice(1)];
          doc = copy;
        } else if (isExclude && Array.isArray(doc)) {
          doc = doc.map((item) => {
            const copy = clone(item);
            for (const p of parts) delete copy[p.slice(1)];
            return copy;
          });
        }
      }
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

function assertDbUp() {
  if (shouldFailDb) {
    throw new Error('Simulated MongoDB failure');
  }
}

function matchFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matchFilter(doc, sub))) return false;
      continue;
    }
    const dv = doc[k];
    if (dv instanceof mongoose.Types.ObjectId || v instanceof mongoose.Types.ObjectId) {
      if (String(dv) !== String(v)) return false;
    } else if (dv !== v) {
      return false;
    }
  }
  return true;
}

function createMapModel(map: Map<string, any>) {
  return {
    findOne(filter: Record<string, any>) {
      assertDbUp();
      const found = Array.from(map.values()).find((d) => matchFilter(d, filter)) || null;
      return makeQuery(found);
    },
    find(filter: Record<string, any>) {
      assertDbUp();
      const found = Array.from(map.values()).filter((d) => matchFilter(d, filter));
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
      return {
        ...stored,
        toObject: () => clone(stored),
      };
    },
    findByIdAndUpdate(id: any, update: any) {
      assertDbUp();
      const existing = map.get(String(id));
      if (!existing) return makeQuery(null);
      if (update.$set) applyDotSet(existing, update.$set);
      return makeQuery(existing);
    },
    findOneAndUpdate(filter: Record<string, any>, update: any, opts?: any) {
      assertDbUp();
      let existing = Array.from(map.values()).find((d) => matchFilter(d, filter));
      if (!existing && opts?.upsert) {
        const _id = new mongoose.Types.ObjectId();
        existing = { ...clone(filter), _id };
        map.set(_id.toString(), existing);
      }
      if (!existing) return makeQuery(null);
      if (update.$set) applyDotSet(existing, update.$set);
      return makeQuery(existing);
    },
    async deleteOne(filter: Record<string, any>) {
      assertDbUp();
      for (const [k, d] of map.entries()) {
        if (matchFilter(d, filter)) {
          map.delete(k);
          return { deletedCount: 1 };
        }
      }
      return { deletedCount: 0 };
    },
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

// Install stubs before importing route modules
const nextAuthPath = req.resolve('next-auth');
stubModule(nextAuthPath, {
  getServerSession: async () => currentSession,
});

stubModule(req.resolve('../features/authentication/services/auth'), {
  authOptions: {},
});

stubModule(req.resolve('../lib/db'), {
  default: async () => {
    assertDbUp();
  },
  connectDB: async () => {
    assertDbUp();
  },
});

stubModule(
  req.resolve('../features/authentication/models/User'),
  { default: createMapModel(users) }
);
stubModule(
  req.resolve('../features/authentication/models/AccountSettings'),
  {
    default: {
      ...createMapModel(accountSettings),
      findOne(filter: Record<string, any>) {
        assertDbUp();
        const found =
          Array.from(accountSettings.values()).find((d) => matchFilter(d, filter)) || null;
        return makeQuery(found);
      },
    },
  }
);
stubModule(
  req.resolve('../features/payments/models/Subscription'),
  { default: createMapModel(subscriptions) }
);
stubModule(
  req.resolve('../features/payments/models/PaymentMethod'),
  { default: createMapModel(paymentMethods) }
);
stubModule(
  req.resolve('../features/profile/models/Profile'),
  { default: createMapModel(profiles) }
);
stubModule(
  req.resolve('../features/authentication/models/Device'),
  { default: createMapModel(devices) }
);
stubModule(
  req.resolve('../features/settings/models/NotificationPreference'),
  { default: createMapModel(notificationPrefs) }
);

const settingsRoute = req('../app/api/settings/route');
const accountRoute = req('../app/api/account-mongoose/route');
const { csrfProtection, generateCSRFToken } = req('../lib/csrf');

function jsonRequest(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

// ─────────────────────────────────────────────────────────────
// 1. Unauthenticated requests -> 401
// ─────────────────────────────────────────────────────────────
test('settings route rejects unauthenticated GET, PUT, DELETE with 401', async () => {
  resetStore();
  assert.equal((await settingsRoute.GET()).status, 401);
  assert.equal(
    (await settingsRoute.PUT(jsonRequest('http://localhost/api/settings', 'PUT', {}))).status,
    401
  );
  assert.equal((await settingsRoute.DELETE()).status, 401);
});

test('account-mongoose route rejects unauthenticated GET, PUT, POST, DELETE with 401', async () => {
  resetStore();
  assert.equal((await accountRoute.GET()).status, 401);
  assert.equal(
    (
      await accountRoute.PUT(
        jsonRequest('http://localhost/api/account-mongoose', 'PUT', {})
      )
    ).status,
    401
  );
  assert.equal(
    (
      await accountRoute.POST(
        jsonRequest('http://localhost/api/account-mongoose', 'POST', {})
      )
    ).status,
    401
  );
  assert.equal(
    (
      await accountRoute.DELETE(
        new NextRequest(
          'http://localhost/api/account-mongoose?type=profile&id=bob-profile-1',
          { method: 'DELETE' }
        )
      )
    ).status,
    401
  );
});

// ─────────────────────────────────────────────────────────────
// 2. Inactive user -> 403
// ─────────────────────────────────────────────────────────────
test('inactive user is denied access with 403 on both routes', async () => {
  resetStore();
  currentSession = { user: { id: INACTIVE_USER_ID.toString(), email: 'inactive@example.com' } };

  assert.equal((await settingsRoute.GET()).status, 403);
  assert.equal((await accountRoute.GET()).status, 403);
});

// ─────────────────────────────────────────────────────────────
// 3. Settings route isolation, initialization & validation
// ─────────────────────────────────────────────────────────────
test('settings GET initializes defaults per user and isolates User A vs User B', async () => {
  resetStore();

  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };
  const resA = await settingsRoute.GET();
  assert.equal(resA.status, 200);
  const bodyA = await resA.json();
  assert.equal(bodyA.settings.profile.email, 'alice@example.com');
  assert.equal(bodyA.settings.profile.firstName, 'Alice');
  assert.equal(bodyA.settings.billing.plan, 'basic');
  assert.equal(bodyA.settings.privacy.twoFactorAuth, false);

  currentSession = { user: { id: USER_B_ID.toString(), email: 'bob@example.com' } };
  const resB = await settingsRoute.GET();
  assert.equal(resB.status, 200);
  const bodyB = await resB.json();
  assert.equal(bodyB.settings.profile.email, 'bob@example.com');
  assert.equal(bodyB.settings.profile.firstName, 'Bob');
  assert.equal(bodyB.settings.billing.plan, 'premium');
  assert.equal(bodyB.settings.billing.paymentMethod, '•••• 4242');
  assert.equal(bodyB.settings.privacy.profileVisibility, 'private');
  assert.equal(bodyB.settings.privacy.twoFactorAuth, true);
});

test('settings PUT ignores client-supplied email, userId, billing, and twoFactorAuth', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };

  const res = await settingsRoute.PUT(
    jsonRequest('http://localhost/api/settings', 'PUT', {
      userId: USER_B_ID.toString(),
      role: 'admin',
      profile: {
        firstName: 'Alicia',
        lastName: 'Wonder',
        email: 'spoofed@example.com',
        phone: '+1 555 111 2222',
        avatar: '',
      },
      notifications: {
        emailNotifications: false,
        pushNotifications: true,
        marketingEmails: false,
        newReleases: true,
        recommendations: false,
      },
      privacy: {
        profileVisibility: 'friends',
        watchHistoryVisibility: false,
        dataCollection: false,
        twoFactorAuth: true,
      },
      appearance: {
        theme: 'light',
        language: 'fr',
        subtitles: false,
        autoplay: false,
        quality: 'medium',
      },
      billing: {
        plan: 'ultra',
        autoRenew: true,
        paymentMethod: '•••• 9999',
      },
    })
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.settings.profile.firstName, 'Alicia');
  assert.equal(body.settings.profile.email, 'alice@example.com');
  assert.equal(body.settings.billing.plan, 'basic');
  assert.equal(body.settings.billing.paymentMethod, '');
  assert.equal(body.settings.privacy.twoFactorAuth, false);
  assert.equal(users.get(USER_A_ID.toString()).role, undefined);
  assert.equal(users.get(USER_B_ID.toString()).firstName, 'Bob');
});

test('settings PUT rejects invalid payload with 400', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };

  const res = await settingsRoute.PUT(
    jsonRequest('http://localhost/api/settings', 'PUT', { profile: { firstName: 123 } })
  );
  assert.equal(res.status, 400);
});

test('settings DELETE resets only authenticated user settings', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };
  await settingsRoute.GET();
  const res = await settingsRoute.DELETE();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.settings.profile.email, 'alice@example.com');
  assert.equal(body.settings.appearance.theme, 'dark');
  // User B untouched
  assert.equal(users.get(USER_B_ID.toString()).settings.appearance.theme, 'light');
});

// ─────────────────────────────────────────────────────────────
// 4. account-mongoose isolation, ownership & privilege protection
// ─────────────────────────────────────────────────────────────
test('account-mongoose GET returns only authenticated user data without sensitive fields', async () => {
  resetStore();
  currentSession = { user: { id: USER_B_ID.toString(), email: 'bob@example.com' } };

  const res = await accountRoute.GET();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user.email, 'bob@example.com');
  assert.equal(body.profiles.length, 1);
  assert.equal(body.profiles[0].pin, undefined);
  assert.equal(body.devices.length, 1);
  assert.equal(body.paymentMethods.length, 1);
});

test('account-mongoose PUT blocks direct subscription mutation with 403 and ignores spoofed userId/email', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };

  const subRes = await accountRoute.PUT(
    jsonRequest('http://localhost/api/account-mongoose', 'PUT', {
      subscription: { planId: 'premium', status: 'active' },
    })
  );
  assert.equal(subRes.status, 403);

  const profRes = await accountRoute.PUT(
    jsonRequest('http://localhost/api/account-mongoose', 'PUT', {
      userId: USER_B_ID.toString(),
      email: 'bob@example.com',
      profile: { firstName: 'AliceUpdated' },
    })
  );
  assert.equal(profRes.status, 200);
  assert.equal(users.get(USER_A_ID.toString()).firstName, 'AliceUpdated');
  assert.equal(users.get(USER_B_ID.toString()).firstName, 'Bob');
});

test('account-mongoose POST creates resources scoped to session user ignoring body userId', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };

  const res = await accountRoute.POST(
    jsonRequest('http://localhost/api/account-mongoose', 'POST', {
      profile: {
        userId: USER_B_ID.toString(),
        name: 'Alice Kid',
        avatarId: 'avatar-2',
      },
    })
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.created.profile.userId, USER_A_ID.toString());
  assert.equal(body.created.profile.pin, undefined);
});

test('account-mongoose DELETE denies deleting another user resource with 404', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };

  const res = await accountRoute.DELETE(
    new NextRequest(
      'http://localhost/api/account-mongoose?type=profile&id=bob-profile-1',
      { method: 'DELETE' }
    )
  );
  assert.equal(res.status, 404);
  assert.equal(profiles.size, 1);

  // Also test paymentMethod and device cross-user delete
  const bobPmId = Array.from(paymentMethods.keys())[0];
  const pmRes = await accountRoute.DELETE(
    new NextRequest(
      `http://localhost/api/account-mongoose?type=paymentMethod&id=${bobPmId}`,
      { method: 'DELETE' }
    )
  );
  assert.equal(pmRes.status, 404);
  assert.equal(paymentMethods.size, 1);

  const devRes = await accountRoute.DELETE(
    new NextRequest(
      'http://localhost/api/account-mongoose?type=device&id=bob-device-1',
      { method: 'DELETE' }
    )
  );
  assert.equal(devRes.status, 404);
  assert.equal(devices.size, 1);
});

// ─────────────────────────────────────────────────────────────
// 5. Database failure -> 500 without fake success
// ─────────────────────────────────────────────────────────────
test('MongoDB failure returns 500 without fake success on both routes', async () => {
  resetStore();
  currentSession = { user: { id: USER_A_ID.toString(), email: 'alice@example.com' } };
  shouldFailDb = true;

  assert.equal((await settingsRoute.GET()).status, 500);
  assert.equal((await accountRoute.GET()).status, 500);
});

// ─────────────────────────────────────────────────────────────
// 6. CSRF validation for state-changing requests
// ─────────────────────────────────────────────────────────────
test('CSRF protection rejects missing/invalid token and accepts valid matching token', () => {
  const withoutToken = new Request('http://localhost/api/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(csrfProtection(withoutToken).valid, false);

  const token = generateCSRFToken();
  const withValidToken = new Request('http://localhost/api/settings', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': token,
      cookie: `csrf_token=${token}`,
    },
  });
  assert.equal(csrfProtection(withValidToken).valid, true);
});
