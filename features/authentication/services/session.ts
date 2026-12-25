import crypto from "crypto";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import User from "@/features/authentication/models/User";
import SessionRecord from "@/features/authentication/models/SessionRecord";
import Device from "@/features/authentication/models/Device";
import LoginActivity from "@/features/authentication/models/LoginActivity";
import { UserDevice } from "@/features/authentication/models/UserDevice";

export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

export function generateSessionId(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function normalizeSessionVersion(value: unknown): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return value;
  }
  return 1;
}

export interface CreateSessionInput {
  userId: string;
  sessionVersion?: number;
  deviceId?: string | null;
  existingSessionId?: string;
}

export function sanitizeDeviceId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  return trimmed;
}

async function recordLoginActivity(params: {
  userId: mongoose.Types.ObjectId;
  sessionId: string;
  deviceId: string | null;
}) {
  try {
    const requestHeaders = await import("next/headers")
      .then(({ headers }) => headers())
      .catch(() => null);
    const userAgent = requestHeaders?.get("user-agent") || "";
    const device = params.deviceId
      ? await Device.findOne({ userId: params.userId, deviceId: params.deviceId })
          .select("deviceType deviceInfo")
          .lean()
      : null;
    const info = device?.deviceInfo || {};
    const browser = info.browser ||
      (userAgent.includes("Edg/") ? "Edge" :
        userAgent.includes("Firefox/") ? "Firefox" :
        userAgent.includes("OPR/") ? "Opera" :
        userAgent.includes("Chrome/") ? "Chrome" :
        userAgent.includes("Safari/") ? "Safari" : "Unknown");
    const platform = info.os || info.platform ||
      (/Android/i.test(userAgent) ? "Android" :
        /iPhone|iPad|iPod/i.test(userAgent) ? "iOS" :
        /Windows/i.test(userAgent) ? "Windows" :
        /Macintosh|Mac OS/i.test(userAgent) ? "macOS" :
        /Linux/i.test(userAgent) ? "Linux" : "Unknown");
    const deviceType = device?.deviceType ||
      (/SmartTV|GoogleTV|AppleTV/i.test(userAgent) ? "tv" :
        /iPad|Tablet/i.test(userAgent) ? "tablet" :
        /iPhone|Android.*Mobile/i.test(userAgent) ? "mobile" :
        /Windows|Macintosh|X11|Linux/i.test(userAgent) ? "desktop" : "web");
    const ipAddress = requestHeaders?.get("x-real-ip") ||
      requestHeaders?.get("x-forwarded-for")?.split(",")[0]?.trim() || "Unknown";
    const location = [
      requestHeaders?.get("x-vercel-ip-city"),
      requestHeaders?.get("x-vercel-ip-country-region"),
      requestHeaders?.get("x-vercel-ip-country"),
    ].filter(Boolean).join(", ") || "Unknown";

    await LoginActivity.create({
      userId: params.userId,
      sessionId: params.sessionId,
      deviceId: params.deviceId || undefined,
      location,
      platform,
      browser,
      deviceType,
      ipAddress,
      isActive: true,
      loginTime: new Date(),
      userAgent: userAgent || undefined,
    });
  } catch (error) {
    console.warn("Login activity could not be recorded:", error instanceof Error ? error.message : error);
  }
}

export async function isDeviceBoundToAnotherActiveSession(params: {
  userId: string;
  sessionId: string;
  deviceId: string;
}): Promise<boolean> {
  const deviceId = sanitizeDeviceId(params.deviceId);
  if (
    !params.userId ||
    !mongoose.Types.ObjectId.isValid(params.userId) ||
    !params.sessionId ||
    !deviceId
  ) {
    return false;
  }

  await connectDB();

  const existing = await SessionRecord.findOne({
    userId: new mongoose.Types.ObjectId(params.userId),
    deviceId,
    sessionId: { $ne: params.sessionId },
    isActive: true,
    status: "active",
    expiresAt: { $gt: new Date() },
  })
    .select("_id")
    .lean();

  return Boolean(existing);
}

export async function resolveVerifiedDeviceId(params: {
  userId: string;
  sessionId: unknown;
  requestedDeviceId?: unknown;
}): Promise<
  | { ok: true; deviceId: string }
  | { ok: false; status: 401 | 403; error: string }
> {
  const { userId, sessionId } = params;
  const requestedDeviceId = sanitizeDeviceId(params.requestedDeviceId);

  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return { ok: false, status: 401, error: "UNAUTHORIZED" };
  }

  if (typeof sessionId !== "string" || !sessionId.trim()) {
    return { ok: false, status: 401, error: "UNAUTHORIZED" };
  }

  await connectDB();

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const sessionRecord = (await SessionRecord.findOne({
    sessionId,
    userId: userObjectId,
    isActive: true,
    status: "active",
    expiresAt: { $gt: new Date() },
  })
    .select("deviceId")
    .lean()) as { deviceId?: string | null } | null;

  if (!sessionRecord) {
    return { ok: false, status: 401, error: "UNAUTHORIZED" };
  }

  const boundDeviceId = sanitizeDeviceId(sessionRecord.deviceId);
  if (!boundDeviceId) {
    // Fail closed: never fall back to an arbitrary client-supplied deviceId.
    return { ok: false, status: 403, error: "DEVICE_BINDING_REQUIRED" };
  }

  if (requestedDeviceId && requestedDeviceId !== boundDeviceId) {
    return { ok: false, status: 403, error: "DEVICE_MISMATCH" };
  }

  const registeredDevice = await Device.findOne({
    userId: userObjectId,
    deviceId: boundDeviceId,
    isActive: true,
  })
    .select("_id")
    .lean();

  if (!registeredDevice) {
    return { ok: false, status: 403, error: "DEVICE_NOT_REGISTERED" };
  }

  return { ok: true, deviceId: boundDeviceId };
}

export async function bindDeviceToSession(params: {
  userId: string;
  sessionId: string;
  deviceId: string;
}) {
  const { userId, sessionId } = params;
  const deviceId = sanitizeDeviceId(params.deviceId);
  if (
    !userId ||
    !mongoose.Types.ObjectId.isValid(userId) ||
    !sessionId ||
    !deviceId
  ) {
    return null;
  }

  await connectDB();

  // Do not allow another active session to claim a deviceId already bound to a different active session.
  const conflict = await isDeviceBoundToAnotherActiveSession({
    userId,
    sessionId,
    deviceId,
  });
  if (conflict) {
    return null;
  }

  try {
    return await SessionRecord.findOneAndUpdate(
      {
        sessionId,
        userId: new mongoose.Types.ObjectId(userId),
        isActive: true,
        status: "active",
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          deviceId,
          lastVerifiedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
  } catch (err: any) {
    // Partial unique index violation means another active session already holds this deviceId.
    if (err?.code === 11000) {
      return null;
    }
    throw err;
  }
}

export async function createSessionRecord(input: CreateSessionInput) {
  if (!input.userId || !mongoose.Types.ObjectId.isValid(input.userId)) {
    throw new Error("Invalid userId for session creation");
  }

  await connectDB();

  const userObjectId = new mongoose.Types.ObjectId(input.userId);
  const version = normalizeSessionVersion(input.sessionVersion);
  const normalizedDeviceId = sanitizeDeviceId(input.deviceId);

  // Idempotency: if a valid active session already exists for this callback invocation, reuse it.
  if (input.existingSessionId) {
    const existing = await SessionRecord.findOne({
      sessionId: input.existingSessionId,
      userId: userObjectId,
      isActive: true,
      status: "active",
    });
    if (existing && existing.expiresAt > new Date()) {
      if (normalizedDeviceId && !existing.deviceId) {
        existing.deviceId = normalizedDeviceId;
        await existing.save?.();
      }
      return existing;
    }
  }

  const sessionId = generateSessionId();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);

  const createdSession = await SessionRecord.create({
    sessionId,
    userId: userObjectId,
    sessionVersion: version,
    deviceId: normalizedDeviceId,
    status: "active",
    isActive: true,
    expiresAt,
    revokedAt: null,
    revokedReason: null,
    lastVerifiedAt: new Date(),
  });

  await recordLoginActivity({
    userId: userObjectId,
    sessionId,
    deviceId: normalizedDeviceId,
  });

  return createdSession;
}

export interface ValidateSessionInput {
  userId?: unknown;
  sessionId?: unknown;
  sessionVersion?: unknown;
  exp?: unknown;
}

export type ValidateSessionResult =
  | {
      valid: true;
      user: {
        _id: mongoose.Types.ObjectId;
        email?: string;
        name?: string;
        onboardingCompleted?: boolean;
        role?: string;
        isActive?: boolean;
        sessionVersion: number;
      };
      sessionId: string;
      sessionVersion: number;
    }
  | {
      valid: false;
      reason:
        | "expired_jwt"
        | "invalid_user_id"
        | "missing_session_id"
        | "invalid_session_version"
        | "user_not_found"
        | "user_inactive"
        | "session_version_mismatch"
        | "session_not_found"
        | "session_user_mismatch"
        | "session_revoked"
        | "session_expired"
        | "db_error";
    };

/**
 * Centralized fail-closed server-side session validation.
 * Checks JWT expiration, user existence/activity, sessionVersion, and SessionRecord state.
 */
export async function validateSession(
  input: ValidateSessionInput
): Promise<ValidateSessionResult> {
  // 1. Check JWT exp claim if present
  if (typeof input.exp === "number" && input.exp * 1000 <= Date.now()) {
    return { valid: false, reason: "expired_jwt" };
  }

  // 2. Validate userId
  if (
    typeof input.userId !== "string" ||
    !input.userId ||
    !mongoose.Types.ObjectId.isValid(input.userId)
  ) {
    return { valid: false, reason: "invalid_user_id" };
  }

  // 3. Require sessionId
  if (typeof input.sessionId !== "string" || !input.sessionId.trim()) {
    return { valid: false, reason: "missing_session_id" };
  }

  // 4. Require valid sessionVersion
  if (
    typeof input.sessionVersion !== "number" ||
    !Number.isInteger(input.sessionVersion) ||
    input.sessionVersion < 1
  ) {
    return { valid: false, reason: "invalid_session_version" };
  }

  try {
    await connectDB();

    const user = (await User.findById(input.userId)
      .select("_id email name onboardingCompleted role isActive sessionVersion")
      .lean()) as any;

    // 5. User must exist
    if (!user) {
      return { valid: false, reason: "user_not_found" };
    }

    // 6. User must be active
    if (user.isActive === false) {
      return { valid: false, reason: "user_inactive" };
    }

    // 7. User sessionVersion must match JWT claim
    const currentVersion = normalizeSessionVersion(user.sessionVersion);
    if (input.sessionVersion !== currentVersion) {
      return { valid: false, reason: "session_version_mismatch" };
    }

    // 8. SessionRecord must exist
    const record = (await SessionRecord.findOne({
      sessionId: input.sessionId,
    }).lean()) as any;

    if (!record) {
      return { valid: false, reason: "session_not_found" };
    }

    // 9. SessionRecord must belong to the same user
    if (String(record.userId) !== String(user._id)) {
      return { valid: false, reason: "session_user_mismatch" };
    }

    // 10. SessionRecord must be active and unrevoked
    if (
      record.isActive !== true ||
      record.status !== "active" ||
      record.revokedAt != null
    ) {
      return { valid: false, reason: "session_revoked" };
    }

    // 11. SessionRecord must not be expired
    if (!record.expiresAt || new Date(record.expiresAt).getTime() <= Date.now()) {
      return { valid: false, reason: "session_expired" };
    }

    return {
      valid: true,
      user: {
        _id: user._id,
        email: user.email,
        name: user.name,
        onboardingCompleted: user.onboardingCompleted,
        role: user.role || "user",
        isActive: user.isActive,
        sessionVersion: currentVersion,
      },
      sessionId: input.sessionId,
      sessionVersion: currentVersion,
    };
  } catch (error) {
    console.error("Session validation failed (fail closed):", error);
    return { valid: false, reason: "db_error" };
  }
}

/**
 * Revoke a single persistent SessionRecord belonging to the given user
 * (used by NextAuth's events.signOut hook for normal sign-out).
 */
export async function revokeSingleSession(params: {
  userId?: unknown;
  sessionId?: unknown;
  reason?: "signout" | "device_revoked" | "account_disabled";
}) {
  const { userId, sessionId, reason = "signout" } = params;
  if (
    typeof userId !== "string" ||
    !userId ||
    !mongoose.Types.ObjectId.isValid(userId) ||
    typeof sessionId !== "string" ||
    !sessionId.trim()
  ) {
    return { revoked: false, revokedSessions: 0 };
  }

  await connectDB();

  const result = await SessionRecord.updateMany(
    {
      userId: new mongoose.Types.ObjectId(userId),
      sessionId: sessionId.trim(),
      isActive: true,
    },
    {
      $set: {
        status: "revoked",
        isActive: false,
        revokedAt: new Date(),
        revokedReason: reason,
      },
    }
  );

  const revokedSessions = result.modifiedCount ?? 0;
  if (revokedSessions > 0) {
    try {
      await LoginActivity.updateMany(
        { userId: new mongoose.Types.ObjectId(userId), sessionId: sessionId.trim(), isActive: true },
        { $set: { isActive: false, logoutTime: new Date() } }
      );
    } catch (error) {
      console.warn("Failed to update login activity on sign-out:", error);
    }
  }
  return { revoked: revokedSessions > 0, revokedSessions };
}

/**
 * Global sign-out: atomically increments User.sessionVersion and revokes all active
 * SessionRecord, LoginActivity, and Device records for that user.
 * Uses a MongoDB transaction when supported (replica sets / Atlas), with a safe
 * fallback that always increments sessionVersion first.
 */
export async function revokeAllUserSessions(userId: string) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error("Invalid userId for global session revocation");
  }

  await connectDB();

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const now = new Date();

  const runUpdates = async (dbSession?: mongoose.ClientSession) => {
    const sessionOpt = dbSession ? { session: dbSession } : {};

    const updatedUser = (await User.findByIdAndUpdate(
      userObjectId,
      { $inc: { sessionVersion: 1 } },
      { returnDocument: "after", ...sessionOpt }
    )
      .select("sessionVersion")
      .lean()) as any;

    if (!updatedUser) {
      throw new Error("User not found during global session revocation");
    }

    const sessionResult = await SessionRecord.updateMany(
      { userId: userObjectId, isActive: true },
      {
        $set: {
          status: "revoked",
          isActive: false,
          revokedAt: now,
          revokedReason: "signout_all",
        },
      },
      sessionOpt
    );

    await LoginActivity.updateMany(
      { userId: userObjectId, isActive: true },
      { $set: { isActive: false, logoutTime: now } },
      sessionOpt
    );

    await Device.updateMany(
      { userId: userObjectId },
      { $set: { isActive: false, lastSeenAt: now } },
      sessionOpt
    );

    return {
      sessionVersion: normalizeSessionVersion(updatedUser.sessionVersion),
      revokedSessions: sessionResult.modifiedCount ?? 0,
    };
  };

  const canUseTransaction =
    typeof mongoose.startSession === "function" &&
    mongoose.connection?.readyState === 1;

  if (!canUseTransaction) {
    return await runUpdates();
  }

  const dbSession = await mongoose.startSession();
  try {
    let result!: { sessionVersion: number; revokedSessions: number };
    await dbSession.withTransaction(async () => {
      result = await runUpdates(dbSession);
    });
    return result;
  } catch (txError: any) {
    const msg = String(txError?.message || "");
    const unsupportedTx =
      txError?.code === 20 ||
      /Transaction numbers are only allowed on a replica set/i.test(msg);
    if (!unsupportedTx) throw txError;
    return await runUpdates();
  } finally {
    await dbSession.endSession();
  }
}

/**
 * Individual device/session revocation scoped strictly to the authenticated user.
 */
export async function revokeDeviceSession(params: {
  userId: string;
  deviceId: string;
}) {
  const { userId, deviceId } = params;
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error("Invalid userId for device revocation");
  }
  if (!deviceId || typeof deviceId !== "string") {
    throw new Error("Invalid deviceId for device revocation");
  }

  await connectDB();

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const now = new Date();

  const [sessionResult, userDeviceDeleted, deviceDeactivated] = await Promise.all([
    SessionRecord.updateMany(
      { userId: userObjectId, deviceId, isActive: true },
      {
        $set: {
          status: "revoked",
          isActive: false,
          revokedAt: now,
          revokedReason: "device_revoked",
        },
      }
    ),
    UserDevice.findOneAndDelete({ deviceId, userId }),
    Device.deactivateDevice(userId, deviceId),
    LoginActivity.updateMany(
      { userId: userObjectId, deviceId, isActive: true },
      { $set: { isActive: false, logoutTime: now } }
    ),
  ]);

  const revokedSessions = sessionResult.modifiedCount ?? 0;
  const revoked = Boolean(revokedSessions > 0 || userDeviceDeleted || deviceDeactivated);

  return {
    revoked,
    revokedSessions,
    deviceDeactivated: Boolean(deviceDeactivated),
    userDeviceRemoved: Boolean(userDeviceDeleted),
  };
}
