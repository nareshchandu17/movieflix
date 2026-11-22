import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import Device from "@/features/authentication/models/Device";
import connectDB from "@/lib/db";

/**
 * GET /api/v1/devices - List the authenticated user's registered devices.
 * Replaces the previously disabled stub with a real implementation.
 */
export async function GET(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const devices = await Device.getUserDevices(session.user.id, false);

    // Determine which devices are currently online (heartbeat within 2 minutes)
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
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
      isCurrentDevice: d.deviceId === req.headers.get("x-device-id"),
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
 * POST /api/v1/devices - Register a new device for the authenticated user.
 */
export async function POST(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json();
    const { deviceId, deviceName, deviceType = "web", browser, os } = body;

    if (!deviceId) {
      return NextResponse.json({ error: "deviceId is required" }, { status: 400 });
    }

    await (Device as any).registerDevice(session.user.id, {
      deviceId,
      deviceName: deviceName || `${browser || "Web"} on ${os || "PC"}`,
      deviceType,
      deviceDetails: { browser, os },
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Device POST error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/**
 * DELETE /api/v1/devices - Deactivate (revoke) a device.
 */
export async function DELETE(req: NextRequest) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const deviceId = searchParams.get("deviceId");

    if (!deviceId) {
      return NextResponse.json({ error: "deviceId is required" }, { status: 400 });
    }

    const result = await (Device as any).deactivateDevice(session.user.id, deviceId);
    if (!result) {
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
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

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
      { deviceId },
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
