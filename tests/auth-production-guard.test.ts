/**
 * @file auth-production-guard.test.ts
 * @description Security tests verifying the test Credentials provider and
 * CSRF bypass flags can NEVER be activated in production, and that the two
 * flags are decoupled.
 *
 * Loads the REAL features/authentication/services/auth.ts and proxy.ts
 * with isolated env vars per test.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';

const req = createRequire(import.meta.url);

const authModulePath = req.resolve('../features/authentication/services/auth');
const proxyModulePath = req.resolve('../proxy');
const dbModulePath = req.resolve('../lib/db');
const userModelPath = req.resolve('../features/authentication/models/User');
const collectionModelPath = req.resolve('../features/history/models/Collection');

function stubModule(resolvedPath: string, exportsObj: any) {
  req.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports: { __esModule: true, ...exportsObj },
  } as any;
}

let mockUsers = new Map<string, any>();

function installDbStubs() {
  stubModule(dbModulePath, {
    default: async () => {},
    connectDB: async () => {},
  });
  stubModule(userModelPath, {
    default: {
      findOne: async ({ email }: { email: string }) => mockUsers.get(email) || null,
      create: async (doc: any) => {
        const stored = { _id: 'test-user-id-1', ...doc };
        mockUsers.set(doc.email, stored);
        return stored;
      },
    },
  });
  stubModule(collectionModelPath, {
    default: {
      create: async () => ({}),
    },
  });
}

function loadFreshAuth(envOverrides: Record<string, string | undefined>) {
  const prev = {
    NODE_ENV: process.env.NODE_ENV,
    ENABLE_TEST_CREDENTIALS_PROVIDER: process.env.ENABLE_TEST_CREDENTIALS_PROVIDER,
    DISABLE_CSRF_FOR_TESTING: process.env.DISABLE_CSRF_FOR_TESTING,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    CSRF_SECRET: process.env.CSRF_SECRET,
  };

  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: 'dummy-google-client-id',
    GOOGLE_CLIENT_SECRET: 'dummy-google-client-secret',
    NEXTAUTH_SECRET: 'test-nextauth-secret',
    CSRF_SECRET: 'test-csrf-secret',
  });

  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete (process.env as any)[k];
    else (process.env as any)[k] = v;
  }

  delete req.cache[authModulePath];
  installDbStubs();

  try {
    return req(authModulePath);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete (process.env as any)[k];
      else (process.env as any)[k] = v;
    }
  }
}

function loadFreshProxy(envOverrides: Record<string, string | undefined>) {
  const prev = {
    NODE_ENV: process.env.NODE_ENV,
    DISABLE_CSRF_FOR_TESTING: process.env.DISABLE_CSRF_FOR_TESTING,
    CSRF_SECRET: process.env.CSRF_SECRET,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
  };

  Object.assign(process.env, {
    CSRF_SECRET: 'test-csrf-secret',
    NEXTAUTH_SECRET: 'test-nextauth-secret',
  });

  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete (process.env as any)[k];
    else (process.env as any)[k] = v;
  }

  delete req.cache[proxyModulePath];

  try {
    return { mod: req(proxyModulePath), restore: () => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete (process.env as any)[k];
        else (process.env as any)[k] = v;
      }
    }};
  } catch (err) {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete (process.env as any)[k];
      else (process.env as any)[k] = v;
    }
    throw err;
  }
}

function providerIds(authMod: any): string[] {
  return (authMod.authOptions?.providers || []).map((p: any) => p.id);
}

test('production with no test flags registers only Google OAuth (no Credentials provider)', () => {
  const mod = loadFreshAuth({
    NODE_ENV: 'production',
    ENABLE_TEST_CREDENTIALS_PROVIDER: undefined,
    DISABLE_CSRF_FOR_TESTING: undefined,
  });

  assert.deepEqual(providerIds(mod), ['google']);
  assert.equal(mod.isTestCredentialsProviderEnabled, false);
});

test('production rejects ENABLE_TEST_CREDENTIALS_PROVIDER=true', () => {
  assert.throws(
    () =>
      loadFreshAuth({
        NODE_ENV: 'production',
        ENABLE_TEST_CREDENTIALS_PROVIDER: 'true',
        DISABLE_CSRF_FOR_TESTING: undefined,
      }),
    /Unsafe authentication configuration/i
  );
});

test('production rejects DISABLE_CSRF_FOR_TESTING=true', () => {
  assert.throws(
    () =>
      loadFreshAuth({
        NODE_ENV: 'production',
        ENABLE_TEST_CREDENTIALS_PROVIDER: undefined,
        DISABLE_CSRF_FOR_TESTING: 'true',
      }),
    /Unsafe authentication configuration/i
  );
});

test('production rejects both test flags enabled together', () => {
  assert.throws(
    () =>
      loadFreshAuth({
        NODE_ENV: 'production',
        ENABLE_TEST_CREDENTIALS_PROVIDER: 'true',
        DISABLE_CSRF_FOR_TESTING: 'true',
      }),
    /Unsafe authentication configuration/i
  );
});

test('development without test flag does not register Credentials provider', () => {
  const mod = loadFreshAuth({
    NODE_ENV: 'development',
    ENABLE_TEST_CREDENTIALS_PROVIDER: undefined,
    DISABLE_CSRF_FOR_TESTING: undefined,
  });

  assert.deepEqual(providerIds(mod), ['google']);
  assert.equal(mod.isTestCredentialsProviderEnabled, false);
});

test('DISABLE_CSRF_FOR_TESTING alone does NOT register Credentials provider even in test mode', () => {
  const mod = loadFreshAuth({
    NODE_ENV: 'test',
    ENABLE_TEST_CREDENTIALS_PROVIDER: undefined,
    DISABLE_CSRF_FOR_TESTING: 'true',
  });

  assert.deepEqual(providerIds(mod), ['google']);
  assert.equal(mod.isTestCredentialsProviderEnabled, false);
});

test('test environment with ENABLE_TEST_CREDENTIALS_PROVIDER=true registers provider without admin escalation', async () => {
  mockUsers = new Map();
  const mod = loadFreshAuth({
    NODE_ENV: 'test',
    ENABLE_TEST_CREDENTIALS_PROVIDER: 'true',
    DISABLE_CSRF_FOR_TESTING: undefined,
  });

  assert.deepEqual(providerIds(mod), ['google', 'credentials']);
  assert.equal(mod.isTestCredentialsProviderEnabled, true);

  const credentialsProvider = mod.authOptions.providers.find(
    (p: any) => p.id === 'credentials'
  );
  assert.ok(credentialsProvider);

  // Attempting to sign in with admin@example.com MUST NOT grant admin role
  const adminAttempt = await credentialsProvider.options.authorize({
    email: 'admin@example.com',
    password: 'ignored',
  });
  assert.ok(adminAttempt);
  assert.equal(adminAttempt.role, 'user');

  // Existing real Google OAuth account must NOT be impersonated
  mockUsers.set('real@example.com', {
    _id: 'real-id',
    email: 'real@example.com',
    googleId: 'google-oauth-sub-12345',
    role: 'admin',
  });
  const realAttempt = await credentialsProvider.options.authorize({
    email: 'real@example.com',
    password: 'ignored',
  });
  assert.equal(realAttempt, null);
});

test('production signIn callback rejects credentials provider as defense in depth', async () => {
  const mod = loadFreshAuth({
    NODE_ENV: 'production',
    ENABLE_TEST_CREDENTIALS_PROVIDER: undefined,
    DISABLE_CSRF_FOR_TESTING: undefined,
  });

  const allowed = await mod.authOptions.callbacks.signIn({
    user: { email: 'admin@example.com' },
    account: { provider: 'credentials' },
  });
  assert.equal(allowed, false);
});

test('production proxy keeps CSRF enabled and rejects DISABLE_CSRF_FOR_TESTING=true', async () => {
  const { mod, restore } = loadFreshProxy({
    NODE_ENV: 'production',
    DISABLE_CSRF_FOR_TESTING: undefined,
  });

  try {
    const prevEnv = process.env.NODE_ENV;
    const prevBypass = process.env.DISABLE_CSRF_FOR_TESTING;

    // 1. Normal production request without CSRF token -> 403
    (process.env as any).NODE_ENV = 'production';
    delete process.env.DISABLE_CSRF_FOR_TESTING;
    const noTokenRes = await mod.proxy(
      new NextRequest('http://localhost:3000/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
      })
    );
    assert.equal(noTokenRes.status, 403);

    // 2. Production with DISABLE_CSRF_FOR_TESTING=true -> 500 fail closed (no bypass)
    process.env.DISABLE_CSRF_FOR_TESTING = 'true';
    const unsafeRes = await mod.proxy(
      new NextRequest('http://localhost:3000/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
      })
    );
    assert.equal(unsafeRes.status, 500);

    (process.env as any).NODE_ENV = prevEnv;
    if (prevBypass === undefined) delete process.env.DISABLE_CSRF_FOR_TESTING;
    else process.env.DISABLE_CSRF_FOR_TESTING = prevBypass;
  } finally {
    restore();
  }
});
