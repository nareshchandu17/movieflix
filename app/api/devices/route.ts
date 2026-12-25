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
import { triggerUserEvent } from "@/lib/pusher/server";

/**
 * GET /api/devices - List the authenticated user's registered devices.
 */
export async function GET(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    const devices = await Device.getUserDevices(session.user.id, true);

    // Determine which devices are currently online (lastPing within 2 minutes)
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const currentDeviceId = req.headers.get("x-device-id") || "";

    const enriched = devices.map((d: any) => {
      const lastPing = d.sessionInfo?.lastPing;
      const isOnline = lastPing ? lastPing > twoMinutesAgo : d.lastActiveAt > twoMinutesAgo;
      return {
        _id: d._id,
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        deviceType: d.deviceType,
        isOnline,
        lastActiveAt: d.lastActiveAt,
        createdAt: d.createdAt,
        lastSeenAt: d.lastSeenAt,
        isActive: d.isActive,
        isCurrentDevice: d.deviceId === currentDeviceId,
        capabilities: d.capabilities || {
          supports4K: false,
          supportsHDR: false,
          maxBitrate: "auto",
        },
        preferences: d.preferences || {
          autoplay: true,
          subtitles: false,
          language: "en",
          quality: "auto",
        },
      };
    });

    return NextResponse.json({ success: true, devices: enriched });
  } catch (err) {
    console.error("Devices GET error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * POST /api/devices - Register a new device for the authenticated user.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const sessionId = typeof token?.sessionId === "string" ? token.sessionId : null;
    if (!sessionId) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const { deviceId: rawDeviceId, deviceName, deviceType = "web", browser, os, location } = await req.json();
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
      return NextResponse.json(
        { error: "DEVICE_ID_CONFLICT" },
        { status: 409 }
      );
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
      location,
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

    // Notify other devices that a new device was registered
    try {
      await triggerUserEvent(session.user.id, "device-registered", {
        deviceId,
        deviceName,
        deviceType,
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn("Pusher sync event failed (device-registered):", pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Device POST error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * PATCH /api/devices - Update device heartbeat (lastActiveAt / lastPing).
 */
export async function PATCH(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    const { deviceId } = await req.json();
    if (!deviceId) {
      return NextResponse.json({ error: "deviceId is required" }, { status: 400 });
    }

    // Verify ownership before updating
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

/**
 * DELETE /api/devices - Deactivate (revoke) a device.
 */
export async function DELETE(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const deviceId = searchParams.get("deviceId");

    if (!deviceId) {
      return NextResponse.json({ error: "deviceId is required" }, { status: 400 });
    }

    // Prevent self-revocation of current device
    const currentDeviceId = req.headers.get("x-device-id");
    if (currentDeviceId === deviceId) {
      return NextResponse.json({ error: "Cannot revoke the current device" }, { status: 400 });
    }

    const revocation = await revokeDeviceSession({
      userId: session.user.id,
      deviceId,
    });
    if (!revocation.revoked) {
      return NextResponse.json({ error: "Device not found or already inactive" }, { status: 404 });
    }

    // Notify other devices that a device was revoked
    try {
      await triggerUserEvent(session.user.id, "device-revoked", {
        deviceId,
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn("Pusher sync event failed (device-revoked):", pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Device DELETE error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
