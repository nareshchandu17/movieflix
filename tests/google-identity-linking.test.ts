/**
 * @file google-identity-linking.test.ts
 * @description Tests for authoritative Google account.providerAccountId resolution,
 * verified email enforcement, email change reconciliation, and explicit account-linking policy.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createRequire } from 'node:module';

process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'dummy-google-id';
process.env.GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || 'dummy-google-secret';
process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'test-nextauth-secret';

const req = createRequire(import.meta.url);

const users = new Map<string, any>();
const collections: any[] = [];

function resetStore() {
  users.clear();
  collections.length = 0;
  delete process.env.ALLOW_VERIFIED_GOOGLE_ACCOUNT_LINKING;
}

function matchFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matchFilter(doc, sub))) return false;
      continue;
    }
    const dv = doc[k];
    if (v && typeof v === 'object' && '$ne' in v) {
      if (String(dv) === String(v.$ne)) return false;
      continue;
    }
    if (v && typeof v === 'object' && '$exists' in v) {
      if ((dv !== undefined) !== v.$exists) return false;
      continue;
    }
    if (dv !== v && String(dv) !== String(v)) return false;
  }
  return true;
}

function stubModule(resolvedPath: string, exportsObj: any) {
  req.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports: { __esModule: true, ...exportsObj },
  } as any;
}

stubModule(req.resolve('../lib/db'), {
  default: async () => {},
  connectDB: async () => {},
});

stubModule(req.resolve('../features/authentication/models/User'), {
  default: {
    findOne: async (filter: Record<string, any>) => {
      const found = Array.from(users.values()).find((u) => matchFilter(u, filter)) || null;
      if (!found) return null;
      if (!found.save) {
        found.save = async () => found;
      }
      return found;
    },
    create: async (doc: any) => {
      const _id = new mongoose.Types.ObjectId();
      const stored = {
        _id,
        role: 'user',
        isActive: true,
        ...doc,
        save: async function () {
          return this;
        },
      };
      users.set(_id.toString(), stored);
      return stored;
    },
    findOneAndUpdate: async (filter: Record<string, any>, update: any) => {
      const found = Array.from(users.values()).find((u) => matchFilter(u, filter)) || null;
      if (!found) return null;
      if (update.$set) Object.assign(found, update.$set);
      return found;
    },
  },
});

stubModule(req.resolve('../features/history/models/Collection'), {
  default: {
    findOneAndUpdate: async (filter: Record<string, any>, update: any, opts?: any) => {
      const existing = collections.find(
        (c) => String(c.userId) === String(filter.userId) && c.isDefault === filter.isDefault
      );
      if (existing) return existing;
      if (opts?.upsert) {
        const doc = { ...(update.$setOnInsert || {}), ...filter };
        collections.push(doc);
        return doc;
      }
      return null;
    },
    create: async (doc: any) => {
      collections.push(doc);
      return doc;
    },
  },
});

const authPath = req.resolve('../features/authentication/services/auth');
delete req.cache[authPath];
const authMod = req(authPath);
const signIn = authMod.authOptions.callbacks.signIn;

test('rejects Google sign-in with missing providerAccountId, missing email, or unverified email', async () => {
  resetStore();

  assert.equal(
    await signIn({
      user: { id: 'u1', email: 'a@example.com' },
      account: { provider: 'google', providerAccountId: '' },
      profile: { email: 'a@example.com', email_verified: true },
    }),
    false
  );

  assert.equal(
    await signIn({
      user: { id: 'u1', email: 'a@example.com' },
      account: { provider: 'google', providerAccountId: 'google-sub-1' },
      profile: { email: 'a@example.com', email_verified: false },
    }),
    false
  );

  assert.equal(
    await signIn({
      user: { id: 'u1' },
      account: { provider: 'google', providerAccountId: 'google-sub-1' },
      profile: { email_verified: true },
    }),
    false
  );

  assert.equal(users.size, 0);
});

test('new Google user persists account.providerAccountId (not user.id) and creates default Watchlist', async () => {
  resetStore();
  const user: any = { id: 'ephemeral-user-id', name: 'Alice', email: 'Alice@Example.com' };

  const ok = await signIn({
    user,
    account: { provider: 'google', providerAccountId: 'google-sub-alice' },
    profile: { email: 'Alice@Example.com', email_verified: true },
  });

  assert.equal(ok, true);
  assert.equal(users.size, 1);
  const created = Array.from(users.values())[0];
  assert.equal(created.googleId, 'google-sub-alice');
  assert.equal(created.email, 'alice@example.com');
  assert.equal(created.isVerified, true);
  assert.equal(created.onboardingCompleted, false);
  assert.equal(collections.length, 1);
  assert.equal(user.id, created._id.toString());
});

test('existing user resolved by googleId keeps same account and reconciles changed email', async () => {
  resetStore();
  const id = new mongoose.Types.ObjectId();
  users.set(id.toString(), {
    _id: id,
    googleId: 'google-sub-alice',
    email: 'old@example.com',
    role: 'user',
    isActive: true,
    isVerified: true,
    onboardingCompleted: true,
    save: async function () {
      return this;
    },
  });

  const user: any = { id: 'other-id', email: 'new@example.com' };
  const ok = await signIn({
    user,
    account: { provider: 'google', providerAccountId: 'google-sub-alice' },
    profile: { email: 'new@example.com', email_verified: true },
  });

  assert.equal(ok, true);
  assert.equal(users.size, 1);
  assert.equal(user.id, id.toString());
  assert.equal(users.get(id.toString()).email, 'new@example.com');
});

test('email match with different googleId is rejected', async () => {
  resetStore();
  const id = new mongoose.Types.ObjectId();
  users.set(id.toString(), {
    _id: id,
    googleId: 'google-sub-original',
    email: 'victim@example.com',
    role: 'user',
    isActive: true,
    isVerified: true,
    save: async function () {
      return this;
    },
  });

  const ok = await signIn({
    user: { id: 'attacker', email: 'victim@example.com' },
    account: { provider: 'google', providerAccountId: 'google-sub-attacker' },
    profile: { email: 'victim@example.com', email_verified: true },
  });

  assert.equal(ok, false);
  assert.equal(users.get(id.toString()).googleId, 'google-sub-original');
});

test('email match with missing googleId rejects implicit link and allows only explicit verified link', async () => {
  resetStore();
  const id = new mongoose.Types.ObjectId();
  users.set(id.toString(), {
    _id: id,
    googleId: undefined,
    email: 'legacy@example.com',
    role: 'user',
    isActive: true,
    isVerified: true,
    onboardingCompleted: true,
  });

  // Default: implicit linking denied
  const implicit = await signIn({
    user: { id: 'new-login', email: 'legacy@example.com' },
    account: { provider: 'google', providerAccountId: 'google-sub-legacy' },
    profile: { email: 'legacy@example.com', email_verified: true },
  });
  assert.equal(implicit, false);
  assert.equal(users.get(id.toString()).googleId, undefined);

  // Explicit linking enabled + verified existing account -> succeeds
  process.env.ALLOW_VERIFIED_GOOGLE_ACCOUNT_LINKING = 'true';
  const explicit = await signIn({
    user: { id: 'new-login', email: 'legacy@example.com' },
    account: { provider: 'google', providerAccountId: 'google-sub-legacy' },
    profile: { email: 'legacy@example.com', email_verified: true },
  });
  assert.equal(explicit, true);
  assert.equal(users.get(id.toString()).googleId, 'google-sub-legacy');
});

test('unverified legacy account and inactive Google account are both rejected', async () => {
  resetStore();
  process.env.ALLOW_VERIFIED_GOOGLE_ACCOUNT_LINKING = 'true';

  const unverifiedId = new mongoose.Types.ObjectId();
  users.set(unverifiedId.toString(), {
    _id: unverifiedId,
    googleId: undefined,
    email: 'unverified@example.com',
    isActive: true,
    isVerified: false,
  });

  assert.equal(
    await signIn({
      user: { email: 'unverified@example.com' },
      account: { provider: 'google', providerAccountId: 'google-sub-u' },
      profile: { email: 'unverified@example.com', email_verified: true },
    }),
    false
  );

  const inactiveId = new mongoose.Types.ObjectId();
  users.set(inactiveId.toString(), {
    _id: inactiveId,
    googleId: 'google-sub-inactive',
    email: 'inactive@example.com',
    isActive: false,
    isVerified: true,
  });

  assert.equal(
    await signIn({
      user: { email: 'inactive@example.com' },
      account: { provider: 'google', providerAccountId: 'google-sub-inactive' },
      profile: { email: 'inactive@example.com', email_verified: true },
    }),
    false
  );
});

test('existing user missing default Watchlist is repaired idempotently on retry sign-in', async () => {
  resetStore();
  const id = new mongoose.Types.ObjectId();
  users.set(id.toString(), {
    _id: id,
    googleId: 'google-sub-partial',
    email: 'partial@example.com',
    role: 'user',
    isActive: true,
    isVerified: true,
    onboardingCompleted: false,
    save: async function () {
      return this;
    },
  });

  // First retry repairs missing Watchlist
  assert.equal(
    await signIn({
      user: { email: 'partial@example.com' },
      account: { provider: 'google', providerAccountId: 'google-sub-partial' },
      profile: { email: 'partial@example.com', email_verified: true },
    }),
    true
  );
  assert.equal(collections.length, 1);
  assert.equal(collections[0].isDefault, true);
  assert.equal(String(collections[0].userId), id.toString());

  // Second sign-in does NOT duplicate default Watchlist
  assert.equal(
    await signIn({
      user: { email: 'partial@example.com' },
      account: { provider: 'google', providerAccountId: 'google-sub-partial' },
      profile: { email: 'partial@example.com', email_verified: true },
    }),
    true
  );
  assert.equal(collections.length, 1);
});
