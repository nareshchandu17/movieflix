import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getToken } from "next-auth/jwt";
import { authOptions } from "@/features/authentication/services/auth";
import Device from "@/features/authentication/models/Device";
import {
  bindDeviceToSession,
  isDeviceBoundToAnotherActiveSession,
  revokeDeviceSession,
  sanitizeDeviceId,
} from "@/features/authentication/services/session";
import connectDB from "@/lib/db";

/**
 * GET /api/v1/devices - List the authenticated user's registered devices.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    await connectDB();

    const devices = await Device.getUserDevices(session.user.id, false);
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const currentDeviceId = req.headers.get("x-device-id") || "";

    const enriched = devices.map((d: any) => ({
      _id: d._id,
      deviceId: d.deviceId,
      deviceName: d.deviceName,
      deviceType: d.deviceType,
      isOnline: (d.sessionInfo?.lastPing || d.lastActiveAt) > twoMinutesAgo,
      lastActiveAt: d.lastActiveAt,
      createdAt: d.createdAt,
      lastSeenAt: d.lastSeenAt,
      isActive: d.isActive,
      isCurrentDevice: d.deviceId === currentDeviceId,
      capabilities: d.capabilities,
      preferences: d.preferences,
    }));

    return NextResponse.json({ success: true, devices: enriched });
  } catch (err) {
    console.error("Devices GET error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * POST /api/v1/devices - Register a new device using the same strict binding rules as /api/devices.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const sessionId = typeof token?.sessionId === "string" ? token.sessionId : null;
    if (!sessionId) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json();
    const { deviceId: rawDeviceId, deviceName, deviceType = "web", browser, os } = body;
    const deviceId = sanitizeDeviceId(rawDeviceId);

    if (!deviceId) {
      return NextResponse.json({ error: "Valid deviceId is required" }, { status: 400 });
    }

    await connectDB();

    // Prevent claiming a deviceId owned by another user account.
    const foreignDevice = await Device.findOne({
      deviceId,
      userId: { $ne: session.user.id },
    })
      .select("_id")
      .lean();
    if (foreignDevice) {
      return NextResponse.json({ error: "DEVICE_ID_CONFLICT" }, { status: 409 });
    }

    // Prevent another active session from claiming an already-bound device identity.
    const activeConflict = await isDeviceBoundToAnotherActiveSession({
      userId: session.user.id,
      sessionId,
      deviceId,
    });
    if (activeConflict) {
      return NextResponse.json(
        { error: "DEVICE_ALREADY_BOUND_TO_ACTIVE_SESSION" },
        { status: 409 }
      );
    }

    await (Device as any).registerDevice(session.user.id, {
      deviceId,
      deviceName: deviceName || `${browser || "Web"} on ${os || "PC"}`,
      deviceType,
      deviceDetails: { browser, os },
    });

    const bound = await bindDeviceToSession({
      userId: session.user.id,
      sessionId,
      deviceId,
    });
    if (!bound) {
      return NextResponse.json(
        { error: "DEVICE_ALREADY_BOUND_TO_ACTIVE_SESSION" },
        { status: 409 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Device POST error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * DELETE /api/v1/devices - Deactivate (revoke) a device and its bound SessionRecord.
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const deviceId = sanitizeDeviceId(searchParams.get("deviceId"));

    if (!deviceId) {
      return NextResponse.json({ error: "Valid deviceId is required" }, { status: 400 });
    }

    await connectDB();

    const result = await revokeDeviceSession({
      userId: session.user.id,
      deviceId,
    });
    if (!result.revoked) {
      return NextResponse.json({ error: "Device not found or already inactive" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Device DELETE error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * PATCH /api/v1/devices - Update device heartbeat (lastActiveAt / lastPing).
 */
export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const { deviceId: rawDeviceId } = await req.json();
    const deviceId = sanitizeDeviceId(rawDeviceId);
    if (!deviceId) {
      return NextResponse.json({ error: "Valid deviceId is required" }, { status: 400 });
    }

    await connectDB();

    const device = await (Device as any).findOne({
      deviceId,
      userId: session.user.id,
      isActive: true,
    });

    if (!device) {
      return NextResponse.json({ error: "Device not found" }, { status: 404 });
    }

    await (Device as any).updateOne(
      { deviceId, userId: session.user.id, isActive: true },
      {
        lastActiveAt: new Date(),
        lastSeenAt: new Date(),
        "sessionInfo.lastPing": new Date(),
      }
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Device PATCH error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
