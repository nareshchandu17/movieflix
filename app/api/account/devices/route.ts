import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import Device from "@/features/authentication/models/Device";
import LoginActivity from "@/features/authentication/models/LoginActivity";
import { revokeDeviceSession } from "@/features/authentication/services/session";
import connectDB from "@/lib/db";
import { triggerUserEvent } from "@/lib/pusher/server";

/**
 * GET /api/account/devices
 * Returns the authenticated user's registered devices, recent login activity,
 * and aggregate device stats.
 *
 * The account page calls this to populate the Security section. It expects:
 *   { data: { devices: Device[], loginActivity: any[], stats: any } }
 */
export async function GET(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [devices, loginActivity] = await Promise.all([
      Device.getUserDevices(session.user.id, true),
      LoginActivity.find({ userId: session.user.id })
        .sort({ loginTime: -1 })
        .limit(20)
        .select("location platform browser deviceType ipAddress isActive loginTime logoutTime")
        .lean(),
    ]);

    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    // Forward the device-id header so the current device is marked
    const currentDeviceId = req.headers.get("x-device-id") ?? "";

    const enriched = devices.map((d: any) => {
      const lastPing: Date | undefined = d.sessionInfo?.lastPing;
      const isOnline = lastPing
        ? lastPing > twoMinutesAgo
        : d.lastActiveAt > twoMinutesAgo;
      return {
        _id: d._id,
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        deviceType: d.deviceType,
        isOnline,
        isCurrentDevice: d.deviceId === currentDeviceId,
        lastActiveAt: d.lastActiveAt,
        createdAt: (d as any).createdAt,
        lastSeenAt: d.lastSeenAt,
        isActive: d.isActive,
        capabilities: d.capabilities ?? {
          supports4K: false,
          supportsHDR: false,
          maxBitrate: "auto",
        },
        preferences: d.preferences ?? {
          autoplay: true,
          subtitles: false,
          language: "en",
          quality: "auto",
        },
      };
    });

    const onlineCount = enriched.filter((d) => d.isOnline).length;

    return NextResponse.json({
      data: {
        devices: enriched,
        loginActivity,
        stats: {
          totalDevices: enriched.length,
          activeDevices: onlineCount,
          lastActivity: enriched[0]?.lastActiveAt ?? null,
        },
      },
    });
  } catch (err) {
    console.error("GET /api/account/devices error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * DELETE /api/account/devices
 * Revokes a specific device by deviceId.
 * Body: { deviceId: string }
 */
export async function DELETE(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { deviceId } = await req.json();
    if (!deviceId) {
      return NextResponse.json({ error: "deviceId is required" }, { status: 400 });
    }

    // Prevent self-revocation
    const currentDeviceId = req.headers.get("x-device-id");
    if (currentDeviceId === deviceId) {
      return NextResponse.json(
        { error: "Cannot revoke the current device" },
        { status: 400 }
      );
    }

    const revocation = await revokeDeviceSession({
      userId: session.user.id,
      deviceId,
    });
    if (!revocation.revoked) {
      return NextResponse.json(
        { error: "Device not found or already inactive" },
        { status: 404 }
      );
    }

    // Notify other devices in real-time
    try {
      await triggerUserEvent(session.user.id, "device-revoked", {
        deviceId,
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn(
        "Pusher sync event failed (device-revoked):",
        pusherErr instanceof Error ? pusherErr.message : pusherErr
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("DELETE /api/account/devices error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
