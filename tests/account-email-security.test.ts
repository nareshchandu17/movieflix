/**
 * @file account-email-security.test.ts
 * @description Security tests for app/api/account/email/route.ts ensuring
 * Google-only users cannot bypass password verification or change login email
 * without verified Google reauthentication and email ownership verification.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';

const req = createRequire(import.meta.url);

const GOOGLE_USER_ID = new mongoose.Types.ObjectId();
const LOCAL_USER_ID = new mongoose.Types.ObjectId();
const INACTIVE_USER_ID = new mongoose.Types.ObjectId();

let currentSession: any = null;
const users = new Map<string, any>();

function resetStore() {
  currentSession = null;
  users.clear();

  users.set(GOOGLE_USER_ID.toString(), {
    _id: GOOGLE_USER_ID,
    email: 'alice@gmail.com',
    googleId: 'google-sub-alice',
    password: null,
    isActive: true,
  });

  users.set(LOCAL_USER_ID.toString(), {
    _id: LOCAL_USER_ID,
    email: 'local@example.com',
    googleId: undefined,
    password: bcrypt.hashSync('CorrectPassword123!', 4),
    isActive: true,
  });

  users.set(INACTIVE_USER_ID.toString(), {
    _id: INACTIVE_USER_ID,
    email: 'inactive@example.com',
    googleId: 'google-sub-inactive',
    password: null,
    isActive: false,
  });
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
});

stubModule(req.resolve('../features/authentication/services/auth'), {
  authOptions: {},
});

stubModule(req.resolve('../lib/db'), {
  default: async () => {},
  connectDB: async () => {},
});

stubModule(req.resolve('../features/authentication/models/User'), {
  default: {
    findById: (id: string) => ({
      select: () => ({
        lean: async () => users.get(String(id)) || null,
      }),
    }),
  },
});

const emailRoute = req('../app/api/account/email/route');

function putEmail(body: unknown) {
  return emailRoute.PUT(
    new NextRequest('http://localhost/api/account/email', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

test('rejects unauthenticated email change with 401', async () => {
  resetStore();
  assert.equal((await putEmail({ currentPassword: 'x', newEmail: 'new@example.com' })).status, 401);
});

test('rejects inactive user with 403', async () => {
  resetStore();
  currentSession = { user: { id: INACTIVE_USER_ID.toString() } };
  assert.equal((await putEmail({ currentPassword: 'x', newEmail: 'new@example.com' })).status, 403);
});

test('blocks Google-only user (password: null) from changing email with arbitrary currentPassword', async () => {
  resetStore();
  currentSession = { user: { id: GOOGLE_USER_ID.toString() } };

  const res = await putEmail({
    currentPassword: 'literally-anything',
    newEmail: 'hijacked@example.com',
  });
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.match(body.error, /managed by Google/i);
  assert.equal(users.get(GOOGLE_USER_ID.toString()).email, 'alice@gmail.com');
});

test('password-backed user still rejects wrong password with 400 and blocks unverified email change with 403', async () => {
  resetStore();
  currentSession = { user: { id: LOCAL_USER_ID.toString() } };

  const wrongRes = await putEmail({
    currentPassword: 'WrongPassword!',
    newEmail: 'new@example.com',
  });
  assert.equal(wrongRes.status, 400);

  const validPwRes = await putEmail({
    currentPassword: 'CorrectPassword123!',
    newEmail: 'new@example.com',
  });
  assert.equal(validPwRes.status, 403);
  assert.equal(users.get(LOCAL_USER_ID.toString()).email, 'local@example.com');
});
