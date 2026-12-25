/**
 * @file api-authorization-final.test.ts
 * @description Final real-MongoDB integration, regression, negative-security,
 * concurrency, and cross-account isolation tests for MovieFlix API Authorization.
 *
 * Spawns an isolated temporary local `mongod` instance (zero production/Atlas contact).
 * Exercises REAL Next.js route handlers and REAL Mongoose models/schemas/indexes.
 * Only external third-party services (NextAuth session/token lookup, Next headers/cookies,
 * Pusher, Cloudinary) are stubbed.
 */

import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import mongoose from "mongoose";
import { NextRequest } from "next/server";

process.env.CSRF_SECRET = "test-csrf-secret-auth-final";
process.env.NEXTAUTH_SECRET = "test-nextauth-secret-auth-final";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
process.env.ADMIN_EMAIL = "admin@movieflix.test";

const req = createRequire(import.meta.url);

// ─────────────────────────────────────────────────────────────
// Mock state for external boundaries ONLY
// ─────────────────────────────────────────────────────────────
let currentSession: any = null;
let currentToken: any = null;
let currentCookies = new Map<string, string>();
let currentHeaders = new Map<string, string>();
const pusherRoomEvents: Array<{ roomId: string; event: string; payload: any }> = [];
const pusherUserEvents: Array<{ userId: string; event: string; payload: any }> = [];

function stubModule(resolvedPath: string, exportsObj: any) {
  req.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports: { __esModule: true, ...exportsObj },
  } as any;
}

// Stub external auth & framework request context
stubModule(req.resolve("next-auth"), {
  getServerSession: async () => currentSession,
  default: () => () => {},
});
stubModule(req.resolve("next-auth/next"), {
  getServerSession: async () => currentSession,
});
stubModule(req.resolve("next-auth/jwt"), {
  getToken: async () => currentToken,
});
stubModule(req.resolve("next/headers"), {
  cookies: async () => ({
    get: (name: string) =>
      currentCookies.has(name) ? { name, value: currentCookies.get(name)! } : undefined,
    getAll: () =>
      Array.from(currentCookies.entries()).map(([name, value]) => ({ name, value })),
  }),
  headers: async () => ({
    get: (name: string) => currentHeaders.get(name.toLowerCase()) ?? null,
  }),
});

// Stub external Pusher service (record broadcasts so we can assert zero unauthorized emits)
stubModule(req.resolve("../lib/pusher/server"), {
  triggerRoomEvent: async (roomId: string, event: string, payload: any) => {
    pusherRoomEvents.push({ roomId, event, payload });
  },
  triggerUserEvent: async (userId: string, event: string, payload: any) => {
    pusherUserEvents.push({ userId, event, payload });
  },
  pusherServer: {
    authorizeChannel: (socketId: string, channelName: string, userData?: any) => ({
      auth: `stub:${socketId}:${channelName}`,
      channel_data: userData ? JSON.stringify(userData) : undefined,
    }),
  },
});

// Stub external Cloudinary upload
stubModule(req.resolve("../lib/cloudinary"), {
  uploadReactionVideo: async () => ({
    videoUrl: "https://res.cloudinary.test/video.webm",
    thumbnailUrl: "https://res.cloudinary.test/thumb.jpg",
    duration: 5,
  }),
});

// Stub authOptions (route handlers only pass it to stubbed getServerSession)
stubModule(req.resolve("../features/authentication/services/auth"), {
  authOptions: {},
});

// Stub DB connector to point strictly at our isolated local mongod
let mongoUri = "";
async function testConnectDB() {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (!mongoUri) throw new Error("Isolated test MongoDB URI not initialized");
  return await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
  });
}
stubModule(req.resolve("../lib/db"), {
  default: testConnectDB,
  connectDB: testConnectDB,
});

// Load REAL Mongoose models
const User = req("../features/authentication/models/User").default;
const Device = req("../features/authentication/models/Device").default;
const SessionRecord = req("../features/authentication/models/SessionRecord").default;
const LoginActivity = req("../features/authentication/models/LoginActivity").default;
const { UserDevice } = req("../features/authentication/models/UserDevice");
const { ActiveStream } = req("../features/history/models/ActiveStream");
const Profile = req("../features/profile/models/Profile").default;
const WatchHistory = req("../features/history/models/WatchHistory").default;
const WatchPartyRoom = req("../features/watch-party/models/WatchPartyRoom").default;
const WatchPartyChatMessage = req("../features/watch-party/models/WatchPartyChatMessage").default;
const WatchPartyMessageRateLimit = req("../features/watch-party/models/WatchPartyMessageRateLimit").default;
const Collection = req("../features/history/models/Collection").default;
const CollectionItem = req("../features/history/models/CollectionItem").default;
const Download = req("../features/downloads/models/Download").default;
const Subscription = req("../features/payments/models/Subscription").default;
const Payment = req("../features/payments/models/Payment").default;
const ReactionClip = req("../features/social/models/ReactionClip").default;

// Load REAL route handlers & session service
const sessionService = req("../features/authentication/services/session");
const devicesRoute = req("../app/api/devices/route");
const v1DevicesRoute = req("../app/api/v1/devices/route");
const streamingCheckRoute = req("../app/api/streaming/check/route");
const streamingHeartbeatRoute = req("../app/api/streaming/heartbeat/route");
const historyRoute = req("../app/api/history/route");
const historyProgressRoute = req("../app/api/history/progress/route");
const historyAllRoute = req("../app/api/history/all/route");
const historyContinueRoute = req("../app/api/history/continue/route");
const wpJoinRoute = req("../app/api/pusher/watchparty/join/route");
const wpPlayerControlRoute = req("../app/api/pusher/watchparty/player-control/route");
const wpSettingsRoute = req("../app/api/pusher/watchparty/settings/route");
const wpTransferControlRoute = req("../app/api/pusher/watchparty/transfer-control/route");
const wpChatRoute = req("../app/api/pusher/watchparty/chat/route");
const pusherAuthRoute = req("../app/api/pusher/auth/route");
const adminAnalyticsRoute = req("../app/api/admin/analytics/route");
const adminReactionsRoute = req("../app/api/admin/reactions/route");
const collectionsRoute = req("../app/api/collections/route");
const downloadByIdRoute = req("../app/api/downloads/[id]/route");
const paymentSubRoute = req("../app/api/payment/subscription/route");
const reactionsCreateRoute = req("../app/api/reactions/create/route");

// ─────────────────────────────────────────────────────────────
// Local isolated mongod lifecycle
// ─────────────────────────────────────────────────────────────
let mongodProc: ChildProcess | null = null;
let mongodDataDir = "";

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function findMongodBinary(): string {
  const candidates = [
    process.env.MONGOD_PATH,
    "C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe",
    "C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe",
    "mongod",
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (c === "mongod" || fs.existsSync(c)) return c;
  }
  throw new Error("mongod binary not found");
}

function waitForPort(port: number, timeoutMs = 15000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      const sock = net.createConnection({ host: "127.0.0.1", port });
      sock.once("connect", () => {
        sock.destroy();
        resolve();
      });
      sock.once("error", () => {
        sock.destroy();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`mongod did not start on port ${port} within ${timeoutMs}ms`));
        } else {
          setTimeout(tryConnect, 150);
        }
      });
    };
    tryConnect();
  });
}

let userA: any;
let userB: any;
let adminUser: any;
let profileA: any;
let profileB: any;

before(async () => {
  const port = await findFreePort();
  mongodDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "movieflix-auth-test-"));
  const mongodBin = findMongodBinary();

  mongodProc = spawn(
    mongodBin,
    ["--dbpath", mongodDataDir, "--port", String(port), "--bind_ip", "127.0.0.1", "--quiet"],
    { stdio: "ignore" }
  );

  await waitForPort(port);
  mongoUri = `mongodb://127.0.0.1:${port}/movieflix_auth_test`;
  await testConnectDB();

  // Ensure real MongoDB unique indexes exist before concurrency tests
  await Promise.all([
    User.syncIndexes(),
    Device.syncIndexes(),
    SessionRecord.syncIndexes(),
    ActiveStream.syncIndexes(),
    Profile.syncIndexes(),
    WatchHistory.syncIndexes(),
    WatchPartyRoom.syncIndexes(),
    Collection.syncIndexes(),
  ]);
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  if (mongodProc) {
    mongodProc.kill();
    await new Promise((r) => mongodProc!.once("exit", r));
  }
  if (mongodDataDir && fs.existsSync(mongodDataDir)) {
    fs.rmSync(mongodDataDir, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  currentSession = null;
  currentToken = null;
  currentCookies = new Map();
  currentHeaders = new Map();
  pusherRoomEvents.length = 0;
  pusherUserEvents.length = 0;

  await Promise.all([
    User.deleteMany({}),
    Device.deleteMany({}),
    SessionRecord.deleteMany({}),
    LoginActivity.deleteMany({}),
    UserDevice.deleteMany({}),
    ActiveStream.deleteMany({}),
    Profile.deleteMany({}),
    WatchHistory.deleteMany({}),
    WatchPartyRoom.deleteMany({}),
    WatchPartyChatMessage.deleteMany({}),
    WatchPartyMessageRateLimit.deleteMany({}),
    Collection.deleteMany({}),
    CollectionItem.deleteMany({}),
    Download.deleteMany({}),
    Subscription.deleteMany({}),
    Payment.deleteMany({}),
    ReactionClip.deleteMany({}),
  ]);

  userA = await User.create({
    email: "alice@movieflix.test",
    name: "Alice Test",
    googleId: "google-alice-1",
    isVerified: true,
    isActive: true,
    role: "user",
    subscription: "mobile",
    subscriptionStatus: "active",
    sessionVersion: 1,
    onboardingCompleted: true,
  });

  userB = await User.create({
    email: "bob@movieflix.test",
    name: "Bob Test",
    googleId: "google-bob-1",
    isVerified: true,
    isActive: true,
    role: "user",
    subscription: "basic",
    subscriptionStatus: "active",
    sessionVersion: 1,
    onboardingCompleted: true,
  });

  adminUser = await User.create({
    email: "admin@movieflix.test",
    name: "Admin Test",
    googleId: "google-admin-1",
    isVerified: true,
    isActive: true,
    role: "admin",
    subscription: "premium",
    subscriptionStatus: "active",
    sessionVersion: 1,
    onboardingCompleted: true,
  });

  profileA = await Profile.create({
    profileId: `prof-a-${new mongoose.Types.ObjectId().toString()}`,
    userId: userA._id,
    name: "Alice Main",
    avatarId: "avatar-1",
    isDefault: true,
  });

  profileB = await Profile.create({
    profileId: `prof-b-${new mongoose.Types.ObjectId().toString()}`,
    userId: userB._id,
    name: "Bob Main",
    avatarId: "avatar-2",
    isDefault: true,
  });
});

function asUser(user: any, sessionId?: string) {
  currentSession = {
    user: {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
    },
  };
  currentToken = sessionId
    ? { id: user._id.toString(), sessionId, sessionVersion: user.sessionVersion || 1 }
    : { id: user._id.toString() };
}

function jsonReq(url: string, method: string, body?: unknown, extraHeaders?: Record<string, string>) {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(extraHeaders || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function createBoundDeviceSession(user: any, deviceId: string) {
  await Device.create({
    userId: user._id,
    deviceId,
    deviceName: `Test ${deviceId}`,
    deviceType: "web",
    isActive: true,
  });
  return await sessionService.createSessionRecord({
    userId: user._id.toString(),
    sessionVersion: user.sessionVersion || 1,
    deviceId,
  });
}

// ═════════════════════════════════════════════════════════════
// AREA A — Device Identity & Concurrent Stream Enforcement
// ═════════════════════════════════════════════════════════════

test("A1: unauthenticated requests are rejected on devices, v1/devices, streaming/check, heartbeat", async () => {
  assert.equal((await devicesRoute.POST(jsonReq("http://localhost/api/devices", "POST", { deviceId: "d1" }))).status, 401);
  assert.equal((await v1DevicesRoute.POST(jsonReq("http://localhost/api/v1/devices", "POST", { deviceId: "d1" }))).status, 401);
  assert.equal((await streamingCheckRoute.POST(jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "d1" }))).status, 401);
  assert.equal((await streamingHeartbeatRoute.POST(jsonReq("http://localhost/api/streaming/heartbeat", "POST", { deviceId: "d1" }))).status, 401);
});

test("A2: unbound session cannot fall back to arbitrary client-supplied deviceId on streaming/check", async () => {
  const s = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: null,
  });
  asUser(userA, s.sessionId);

  const res = await streamingCheckRoute.POST(
    jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "spoofed-device-1" })
  );
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error, "DEVICE_BINDING_REQUIRED");
});

test("A3: User A cannot register or claim a deviceId owned by User B (/api/devices & /api/v1/devices)", async () => {
  await Device.create({
    userId: userB._id,
    deviceId: "bob-owned-dev",
    deviceName: "Bob TV",
    deviceType: "tv",
    isActive: true,
  });
  const sA = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: null,
  });
  asUser(userA, sA.sessionId);

  const r1 = await devicesRoute.POST(
    jsonReq("http://localhost/api/devices", "POST", { deviceId: "bob-owned-dev" })
  );
  assert.equal(r1.status, 409);
  assert.equal((await r1.json()).error, "DEVICE_ID_CONFLICT");

  const r2 = await v1DevicesRoute.POST(
    jsonReq("http://localhost/api/v1/devices", "POST", { deviceId: "bob-owned-dev" })
  );
  assert.equal(r2.status, 409);
  assert.equal((await r2.json()).error, "DEVICE_ID_CONFLICT");
});

test("A4: second active session of User A cannot claim deviceId bound to User A's first active session", async () => {
  await createBoundDeviceSession(userA, "alice-dev-1");
  const s2 = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: null,
  });
  asUser(userA, s2.sessionId);

  const r1 = await devicesRoute.POST(
    jsonReq("http://localhost/api/devices", "POST", { deviceId: "alice-dev-1" })
  );
  assert.equal(r1.status, 409);
  assert.equal((await r1.json()).error, "DEVICE_ALREADY_BOUND_TO_ACTIVE_SESSION");

  const r2 = await v1DevicesRoute.POST(
    jsonReq("http://localhost/api/v1/devices", "POST", { deviceId: "alice-dev-1" })
  );
  assert.equal(r2.status, 409);
  assert.equal((await r2.json()).error, "DEVICE_ALREADY_BOUND_TO_ACTIVE_SESSION");
});

test("A5: concurrent POST /api/devices from two active sessions claiming same deviceId allows ONLY ONE winner", async () => {
  const s1 = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: null,
  });
  const s2 = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: null,
  });

  // Exercise bindDeviceToSession directly in parallel (same race condition hit by concurrent POST /api/devices)
  const [b1, b2] = await Promise.all([
    sessionService.bindDeviceToSession({
      userId: userA._id.toString(),
      sessionId: s1.sessionId,
      deviceId: "shared-race-dev",
    }),
    sessionService.bindDeviceToSession({
      userId: userA._id.toString(),
      sessionId: s2.sessionId,
      deviceId: "shared-race-dev",
    }),
  ]);

  const winners = [b1, b2].filter(Boolean);
  assert.equal(
    winners.length,
    1,
    `Expected exactly 1 active session bound to 'shared-race-dev', got ${winners.length}`
  );
});

test("A6: inactive or unregistered device is rejected on streaming/check", async () => {
  await Device.create({
    userId: userA._id,
    deviceId: "alice-inactive-dev",
    deviceName: "Old Phone",
    deviceType: "mobile",
    isActive: false,
  });
  const s = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: "alice-inactive-dev",
  });
  asUser(userA, s.sessionId);

  const res = await streamingCheckRoute.POST(
    jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "alice-inactive-dev" })
  );
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "DEVICE_NOT_REGISTERED");
});

test("A7: mismatched deviceId vs session binding is rejected on streaming/check and heartbeat", async () => {
  await createBoundDeviceSession(userA, "alice-dev-bound");
  await Device.create({
    userId: userA._id,
    deviceId: "alice-dev-other",
    deviceName: "Other Device",
    deviceType: "web",
    isActive: true,
  });
  await ActiveStream.create({
    userId: userA._id.toString(),
    deviceId: "alice-dev-other",
    lastHeartbeat: new Date(Date.now() - 30_000),
  });

  const s = await SessionRecord.findOne({ userId: userA._id, deviceId: "alice-dev-bound" }).lean();
  asUser(userA, s.sessionId);

  const checkRes = await streamingCheckRoute.POST(
    jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "alice-dev-other" })
  );
  assert.equal(checkRes.status, 403);
  assert.equal((await checkRes.json()).error, "DEVICE_MISMATCH");

  const hbRes = await streamingHeartbeatRoute.POST(
    jsonReq("http://localhost/api/streaming/heartbeat", "POST", { deviceId: "alice-dev-other" })
  );
  assert.equal(hbRes.status, 403);
  assert.equal((await hbRes.json()).error, "DEVICE_MISMATCH");
});

test("A8: concurrent stream limit (mobile=1) allows re-entry for same device, blocks 2nd device", async () => {
  const s1 = await createBoundDeviceSession(userA, "alice-stream-1");
  const s2 = await createBoundDeviceSession(userA, "alice-stream-2");

  // Device 1 starts streaming -> 200
  asUser(userA, s1.sessionId);
  const first = await streamingCheckRoute.POST(
    jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "alice-stream-1" })
  );
  assert.equal(first.status, 200);

  // Device 1 re-enters its own active stream -> 200
  const reentry = await streamingCheckRoute.POST(
    jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "alice-stream-1" })
  );
  assert.equal(reentry.status, 200);

  // Device 2 exceeds mobile limit (1) -> 429
  asUser(userA, s2.sessionId);
  const second = await streamingCheckRoute.POST(
    jsonReq("http://localhost/api/streaming/check", "POST", { deviceId: "alice-stream-2" })
  );
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error, "STREAM_LIMIT_EXCEEDED");
});

test("A9: simultaneous streaming/check requests from 2 verified devices cannot exceed mobile limit (1)", async () => {
  const s1 = await createBoundDeviceSession(userA, "alice-race-1");
  const s2 = await createBoundDeviceSession(userA, "alice-race-2");

  // Use distinct NextRequest objects; stub getToken per request via Authorization header
  const jwtCacheEntry = req.cache[req.resolve("next-auth/jwt")]!;
  const origGetToken = jwtCacheEntry.exports.getToken;
  jwtCacheEntry.exports.getToken = async ({ req: r }: any) => ({
    id: userA._id.toString(),
    sessionId: r.headers.get("x-test-session"),
    sessionVersion: 1,
  });

  try {
    currentSession = {
      user: { id: userA._id.toString(), email: userA.email, name: userA.name, role: "user" },
    };

    const [r1, r2] = await Promise.all([
      streamingCheckRoute.POST(
        jsonReq(
          "http://localhost/api/streaming/check",
          "POST",
          { deviceId: "alice-race-1" },
          { "x-test-session": s1.sessionId }
        )
      ),
      streamingCheckRoute.POST(
        jsonReq(
          "http://localhost/api/streaming/check",
          "POST",
          { deviceId: "alice-race-2" },
          { "x-test-session": s2.sessionId }
        )
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(
      statuses,
      [200, 429],
      `Expected [200, 429] under concurrent mobile limit=1, got ${JSON.stringify(statuses)}`
    );
  } finally {
    jwtCacheEntry.exports.getToken = origGetToken;
  }
});

test("A10: revoked or expired session is rejected on streaming/check and heartbeat", async () => {
  const s = await createBoundDeviceSession(userA, "alice-rev-dev");
  await ActiveStream.create({
    userId: userA._id.toString(),
    deviceId: "alice-rev-dev",
    lastHeartbeat: new Date(),
  });
  await sessionService.revokeSingleSession({
    userId: userA._id.toString(),
    sessionId: s.sessionId,
  });

  asUser(userA, s.sessionId);
  assert.equal(
    (await streamingCheckRoute.POST(jsonReq("http://localhost/api/streaming/check", "POST", {}))).status,
    401
  );
  assert.equal(
    (await streamingHeartbeatRoute.POST(jsonReq("http://localhost/api/streaming/heartbeat", "POST", {}))).status,
    401
  );
});

test("A11: re-registering a previously deactivated device owned by the SAME user succeeds without E11000", async () => {
  await Device.create({
    userId: userA._id,
    deviceId: "alice-reactivate-dev",
    deviceName: "Old Laptop",
    deviceType: "web",
    isActive: false,
  });
  const s = await sessionService.createSessionRecord({
    userId: userA._id.toString(),
    sessionVersion: 1,
    deviceId: null,
  });
  asUser(userA, s.sessionId);

  const res = await devicesRoute.POST(
    jsonReq("http://localhost/api/devices", "POST", {
      deviceId: "alice-reactivate-dev",
      deviceName: "Reactivated Laptop",
    })
  );
  assert.equal(res.status, 200);
  const dev = await Device.findOne({ deviceId: "alice-reactivate-dev" }).lean();
  assert.equal(dev.isActive, true);
});

// ═════════════════════════════════════════════════════════════
// AREA B — Watch-History Profile Ownership & ObjectId Consistency
// ═════════════════════════════════════════════════════════════

test("B1: unauthenticated callers are rejected on all history routes", async () => {
  assert.equal((await historyRoute.GET(new NextRequest("http://localhost/api/history"))).status, 401);
  assert.equal((await historyRoute.POST(jsonReq("http://localhost/api/history", "POST", {}))).status, 401);
  assert.equal((await historyProgressRoute.GET(new NextRequest("http://localhost/api/history/progress?contentId=550"))).status, 401);
  assert.equal((await historyProgressRoute.POST(jsonReq("http://localhost/api/history/progress", "POST", {}))).status, 401);
  assert.equal((await historyAllRoute.GET(new NextRequest("http://localhost/api/history/all"))).status, 401);
  assert.equal((await historyAllRoute.DELETE(new NextRequest("http://localhost/api/history/all"))).status, 401);
  assert.equal((await historyContinueRoute.GET(new NextRequest("http://localhost/api/history/continue"))).status, 401);
});

test("B2: User A can write/read/progress/continue/delete watch history using Profile.profileId cookie mapped to ObjectId", async () => {
  asUser(userA);
  currentCookies.set("mf_active_profile", profileA.profileId);

  const postRes = await historyRoute.POST(
    jsonReq("http://localhost/api/history", "POST", {
      contentId: "550",
      contentType: "movie",
      progress: 600,
      duration: 3600,
    })
  );
  assert.equal(postRes.status, 200);

  const stored = await WatchHistory.findOne({ contentId: "550" }).lean();
  assert.ok(stored);
  assert.equal(String(stored.profileId), String(profileA._id));

  const getRes = await historyRoute.GET(new NextRequest("http://localhost/api/history"));
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json();
  assert.equal(getBody.history.length, 1);

  const progRes = await historyProgressRoute.GET(
    new NextRequest("http://localhost/api/history/progress?contentId=550")
  );
  assert.equal(progRes.status, 200);
  assert.equal((await progRes.json()).data.progress, 600);

  const contRes = await historyContinueRoute.GET(
    new NextRequest("http://localhost/api/history/continue")
  );
  assert.equal(contRes.status, 200);
  assert.equal((await contRes.json()).data.length, 1);

  const allRes = await historyAllRoute.GET(new NextRequest("http://localhost/api/history/all"));
  assert.equal(allRes.status, 200);
  assert.equal((await allRes.json()).data.length, 1);

  const delRes = await historyAllRoute.DELETE(new NextRequest("http://localhost/api/history/all"));
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).deletedCount, 1);
});

test("B3: User A supplying User B's profileId cookie is rejected with 403 and cannot touch User B's history", async () => {
  await WatchHistory.create({
    profileId: profileB._id,
    contentId: "999",
    contentType: "movie",
    progress: 1200,
    duration: 3600,
  });

  asUser(userA);
  currentCookies.set("mf_active_profile", profileB.profileId);

  assert.equal((await historyRoute.GET(new NextRequest("http://localhost/api/history"))).status, 403);
  assert.equal(
    (
      await historyRoute.POST(
        jsonReq("http://localhost/api/history", "POST", {
          contentId: "999",
          contentType: "movie",
          progress: 10,
          duration: 3600,
        })
      )
    ).status,
    403
  );
  assert.equal(
    (await historyProgressRoute.GET(new NextRequest("http://localhost/api/history/progress?contentId=999"))).status,
    403
  );
  assert.equal(
    (
      await historyProgressRoute.POST(
        jsonReq("http://localhost/api/history/progress", "POST", {
          contentId: "999",
          progress: 50,
          duration: 3600,
        })
      )
    ).status,
    403
  );
  assert.equal((await historyAllRoute.GET(new NextRequest("http://localhost/api/history/all"))).status, 403);
  assert.equal((await historyAllRoute.DELETE(new NextRequest("http://localhost/api/history/all"))).status, 403);
  assert.equal((await historyContinueRoute.GET(new NextRequest("http://localhost/api/history/continue"))).status, 403);

  // Verify User B's history is completely untouched
  const bobItem = await WatchHistory.findOne({ profileId: profileB._id, contentId: "999" }).lean();
  assert.ok(bobItem);
  assert.equal(bobItem.progress, 1200);
});

test("B4: nonexistent profileId cookie is rejected with 403", async () => {
  asUser(userA);
  currentCookies.set("mf_active_profile", "nonexistent-profile-uuid");
  assert.equal((await historyRoute.GET(new NextRequest("http://localhost/api/history"))).status, 403);
  assert.equal(
    (
      await historyRoute.POST(
        jsonReq("http://localhost/api/history", "POST", {
          contentId: "550",
          contentType: "movie",
          progress: 100,
          duration: 3600,
        })
      )
    ).status,
    403
  );
});

// ═════════════════════════════════════════════════════════════
// AREA C — Watch-Party Authorization
// ═════════════════════════════════════════════════════════════

test("C1: locked room blocks new participant join (403) while allowing existing participant re-entry (200)", async () => {
  await WatchPartyRoom.create({
    roomId: "LOCKED1",
    name: "Locked Party",
    hostId: userA._id,
    movieId: "550",
    roomLocked: true,
    isActive: true,
    participants: [{ userId: userA._id.toString(), userName: "Alice", isHost: true }],
  });

  // New user B blocked
  asUser(userB);
  const bRes = await wpJoinRoute.POST(
    jsonReq("http://localhost/api/pusher/watchparty/join", "POST", { roomId: "LOCKED1" })
  );
  assert.equal(bRes.status, 403);

  // Existing host A can re-enter
  asUser(userA);
  const aRes = await wpJoinRoute.POST(
    jsonReq("http://localhost/api/pusher/watchparty/join", "POST", { roomId: "LOCKED1" })
  );
  assert.equal(aRes.status, 200);
});

test("C2: non-participant and non-controller cannot control playback and emit ZERO Pusher broadcasts", async () => {
  await WatchPartyRoom.create({
    roomId: "CTRL01",
    name: "Control Party",
    hostId: userA._id,
    movieId: "550",
    isActive: true,
    participants: [
      { userId: userA._id.toString(), userName: "Alice", isHost: true },
      { userId: userB._id.toString(), userName: "Bob", isHost: false },
    ],
  });

  // Non-participant adminUser -> 404, 0 broadcasts
  asUser(adminUser);
  const r1 = await wpPlayerControlRoute.POST(
    jsonReq("http://localhost/api/pusher/watchparty/player-control", "POST", {
      roomId: "CTRL01",
      action: "play",
    })
  );
  assert.equal(r1.status, 404);
  assert.equal(pusherRoomEvents.length, 0);

  // Non-host participant Bob -> 403, 0 broadcasts
  asUser(userB);
  const r2 = await wpPlayerControlRoute.POST(
    jsonReq("http://localhost/api/pusher/watchparty/player-control", "POST", {
      roomId: "CTRL01",
      action: "play",
    })
  );
  assert.equal(r2.status, 403);
  assert.equal(pusherRoomEvents.length, 0);

  // Host Alice -> 200, 1 broadcast
  asUser(userA);
  const r3 = await wpPlayerControlRoute.POST(
    jsonReq("http://localhost/api/pusher/watchparty/player-control", "POST", {
      roomId: "CTRL01",
      action: "play",
    })
  );
  assert.equal(r3.status, 200);
  assert.equal(pusherRoomEvents.length, 1);
  assert.equal(pusherRoomEvents[0].event, "player-control");
});

test("C3: simultaneous join requests by same user do not duplicate participant entry", async () => {
  await WatchPartyRoom.create({
    roomId: "RACE01",
    name: "Race Party",
    hostId: userA._id,
    movieId: "550",
    isActive: true,
    participants: [{ userId: userA._id.toString(), userName: "Alice", isHost: true }],
  });

  asUser(userB);
  const [r1, r2] = await Promise.all([
    wpJoinRoute.POST(jsonReq("http://localhost/api/pusher/watchparty/join", "POST", { roomId: "RACE01" })),
    wpJoinRoute.POST(jsonReq("http://localhost/api/pusher/watchparty/join", "POST", { roomId: "RACE01" })),
  ]);

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  const room = await WatchPartyRoom.findOne({ roomId: "RACE01" }).lean();
  const bobEntries = room.participants.filter((p: any) => p.userId === userB._id.toString());
  assert.equal(bobEntries.length, 1);
});

test("C4: watchparty settings, transfer-control, chat, and pusher/auth enforce participant/host boundaries", async () => {
  await WatchPartyRoom.create({
    roomId: "REG001",
    name: "Regression Party",
    hostId: userA._id,
    movieId: "550",
    isActive: true,
    participants: [
      { userId: userA._id.toString(), userName: "Alice", isHost: true },
      { userId: userB._id.toString(), userName: "Bob", isHost: false },
    ],
  });

  // Non-host Bob cannot change settings or transfer control
  asUser(userB);
  assert.equal(
    (
      await wpSettingsRoute.PATCH(
        jsonReq("http://localhost/api/pusher/watchparty/settings", "PATCH", {
          roomId: "REG001",
          roomLocked: true,
        })
      )
    ).status,
    403
  );
  assert.equal(
    (
      await wpTransferControlRoute.POST(
        jsonReq("http://localhost/api/pusher/watchparty/transfer-control", "POST", {
          roomId: "REG001",
          targetUserId: userB._id.toString(),
        })
      )
    ).status,
    403
  );

  // Non-participant cannot read/send chat or authorize presence channel
  asUser(adminUser);
  assert.equal(
    (await wpChatRoute.GET(new NextRequest("http://localhost/api/pusher/watchparty/chat?roomId=REG001"))).status,
    404
  );
  assert.equal(
    (
      await wpChatRoute.POST(
        jsonReq("http://localhost/api/pusher/watchparty/chat", "POST", {
          roomId: "REG001",
          message: "intrusion",
        })
      )
    ).status,
    404
  );
  assert.equal(
    (
      await pusherAuthRoute.POST(
        jsonReq("http://localhost/api/pusher/auth", "POST", {
          socket_id: "123.456",
          channel_name: "presence-room-REG001",
        })
      )
    ).status,
    403
  );

  // User A cannot subscribe to User B's private-user or private-signal channels
  asUser(userA);
  assert.equal(
    (
      await pusherAuthRoute.POST(
        jsonReq("http://localhost/api/pusher/auth", "POST", {
          socket_id: "123.456",
          channel_name: `private-user-${userB._id.toString()}`,
        })
      )
    ).status,
    403
  );
  assert.equal(
    (
      await pusherAuthRoute.POST(
        jsonReq("http://localhost/api/pusher/auth", "POST", {
          socket_id: "123.456",
          channel_name: `private-signal-${userB._id.toString()}`,
        })
      )
    ).status,
    403
  );
});

// ═════════════════════════════════════════════════════════════
// AREA D — General Authorization Regression
// ═════════════════════════════════════════════════════════════

test("D1: admin analytics & moderation reject unauthenticated (401) and non-admin (403), allow admin (200)", async () => {
  assert.equal((await adminAnalyticsRoute.GET()).status, 401);
  assert.equal((await adminReactionsRoute.GET(new NextRequest("http://localhost/api/admin/reactions"))).status, 401);

  asUser(userA);
  assert.equal((await adminAnalyticsRoute.GET()).status, 403);
  assert.equal((await adminReactionsRoute.GET(new NextRequest("http://localhost/api/admin/reactions"))).status, 403);
  assert.equal(
    (
      await adminReactionsRoute.PATCH(
        jsonReq("http://localhost/api/admin/reactions", "PATCH", {
          id: new mongoose.Types.ObjectId().toString(),
          status: "approved",
        })
      )
    ).status,
    403
  );

  asUser(adminUser);
  assert.equal((await adminAnalyticsRoute.GET()).status, 200);
  assert.equal((await adminReactionsRoute.GET(new NextRequest("http://localhost/api/admin/reactions"))).status, 200);
});

test("D2: collections isolate User A and User B", async () => {
  await Collection.create({ userId: userB._id, name: "Bob Secrets" });

  assert.equal((await collectionsRoute.GET(new NextRequest("http://localhost/api/collections"))).status, 401);

  asUser(userA);
  const res = await collectionsRoute.GET(new NextRequest("http://localhost/api/collections"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.collections.length, 0);
});

test("D3: downloads [id] blocks cross-account read and delete", async () => {
  const bobDl = await Download.create({
    userId: userB._id,
    contentType: "movie",
    contentId: "550",
    contentKey: "movie:550",
    title: "Fight Club",
    fileName: "fight-club.mp4",
    quality: "1080p",
    status: "COMPLETED",
  });

  const ctx = { params: Promise.resolve({ id: bobDl._id.toString() }) };
  assert.equal((await downloadByIdRoute.GET(new NextRequest("http://localhost/api/downloads/x"), ctx)).status, 401);

  asUser(userA);
  assert.equal((await downloadByIdRoute.GET(new NextRequest("http://localhost/api/downloads/x"), ctx)).status, 404);
  assert.equal((await downloadByIdRoute.DELETE(new NextRequest("http://localhost/api/downloads/x"), ctx)).status, 404);
});

test("D4: payment/subscription isolates User A from User B subscription and cancellation", async () => {
  await Subscription.create({
    userId: userB._id.toString(),
    planId: "basic",
    status: "active",
    billingCycle: "monthly",
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 86_400_000 * 30),
    razorpaySubscriptionId: "sub_bob_1",
  });

  assert.equal((await paymentSubRoute.GET(new NextRequest("http://localhost/api/payment/subscription"))).status, 401);

  asUser(userA);
  const getRes = await paymentSubRoute.GET(new NextRequest("http://localhost/api/payment/subscription"));
  assert.equal(getRes.status, 200);
  assert.equal((await getRes.json()).hasActiveSubscription, false);

  const delRes = await paymentSubRoute.DELETE(new NextRequest("http://localhost/api/payment/subscription", { method: "DELETE" }));
  assert.equal(delRes.status, 404);

  const bobSub = await Subscription.findOne({ userId: userB._id.toString() }).lean();
  assert.equal(bobSub.cancelAtPeriodEnd, false);
});

test("D5: reactions/create derives userId from session (ignores forged form userId) and forces pending moderation", async () => {
  const form = new FormData();
  form.append("video", new File([Buffer.from("fake-webm-bytes")], "r.webm", { type: "video/webm" }));
  form.append("movieId", "550");
  form.append("movieTimestamp", "120");
  form.append("moodEmoji", "🔥");
  form.append("userId", userB._id.toString());
  form.append("showInFeed", "true");

  assert.equal(
    (
      await reactionsCreateRoute.POST(
        new NextRequest("http://localhost/api/reactions/create", { method: "POST", body: form })
      )
    ).status,
    401
  );

  asUser(userA);
  const form2 = new FormData();
  form2.append("video", new File([Buffer.from("fake-webm-bytes")], "r.webm", { type: "video/webm" }));
  form2.append("movieId", "550");
  form2.append("movieTimestamp", "120");
  form2.append("moodEmoji", "🔥");
  form2.append("userId", userB._id.toString());
  form2.append("showInFeed", "true");

  const res = await reactionsCreateRoute.POST(
    new NextRequest("http://localhost/api/reactions/create", { method: "POST", body: form2 })
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(String(body.reaction.userId), userA._id.toString());
  assert.equal(body.reaction.status, "pending");
  assert.equal(body.reaction.showInFeed, false);
});
