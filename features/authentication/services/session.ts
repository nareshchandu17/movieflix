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

export async function createSessionRecord(input: CreateSessionInput) {
  if (!input.userId || !mongoose.Types.ObjectId.isValid(input.userId)) {
    throw new Error("Invalid userId for session creation");
  }

  await connectDB();

  const userObjectId = new mongoose.Types.ObjectId(input.userId);
  const version = normalizeSessionVersion(input.sessionVersion);

  // Idempotency: if a valid active session already exists for this callback invocation, reuse it.
  if (input.existingSessionId) {
    const existing = await SessionRecord.findOne({
      sessionId: input.existingSessionId,
      userId: userObjectId,
      isActive: true,
      status: "active",
    });
    if (existing && existing.expiresAt > new Date()) {
      return existing;
    }
  }

  const sessionId = generateSessionId();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);

  return await SessionRecord.create({
    sessionId,
    userId: userObjectId,
    sessionVersion: version,
    deviceId: input.deviceId || null,
    status: "active",
    isActive: true,
    expiresAt,
    revokedAt: null,
    revokedReason: null,
    lastVerifiedAt: new Date(),
  });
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
 * Global sign-out: atomically increments User.sessionVersion and revokes all active
 * SessionRecord, LoginActivity, and Device records for that user.
 */
export async function revokeAllUserSessions(userId: string) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error("Invalid userId for global session revocation");
  }

  await connectDB();

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const now = new Date();

  const updatedUser = (await User.findByIdAndUpdate(
    userObjectId,
    { $inc: { sessionVersion: 1 } },
    { new: true }
  )
    .select("sessionVersion")
    .lean()) as any;

  if (!updatedUser) {
    throw new Error("User not found during global session revocation");
  }

  const [sessionResult] = await Promise.all([
    SessionRecord.updateMany(
      { userId: userObjectId, isActive: true },
      {
        $set: {
          status: "revoked",
          isActive: false,
          revokedAt: now,
          revokedReason: "signout_all",
        },
      }
    ),
    LoginActivity.updateMany(
      { userId: userObjectId, isActive: true },
      { $set: { isActive: false, logoutTime: now } }
    ),
    Device.updateMany(
      { userId: userObjectId },
      { $set: { isActive: false, lastSeenAt: now } }
    ),
  ]);

  return {
    sessionVersion: normalizeSessionVersion(updatedUser.sessionVersion),
    revokedSessions: sessionResult.modifiedCount ?? 0,
  };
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
