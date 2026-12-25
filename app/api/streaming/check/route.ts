import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getToken } from "next-auth/jwt";
import { authOptions } from "@/features/authentication/services/auth";
import User from "@/features/authentication/models/User";
import Device from "@/features/authentication/models/Device";
import SessionRecord from "@/features/authentication/models/SessionRecord";
import { ActiveStream } from "@/features/history/models/ActiveStream";
import { sanitizeDeviceId } from "@/features/authentication/services/session";
import connectDB from "@/lib/db";

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const requestedDeviceId = sanitizeDeviceId(body?.deviceId);

    await connectDB();

    const user = (await User.findById(session.user.id)) as any;
    if (!user || user.isActive === false) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    // 1. Subscription Check
    if (user.subscriptionStatus !== "active" && user.subscriptionStatus !== "past_due") {
      return NextResponse.json({ error: "SUBSCRIPTION_REQUIRED" }, { status: 403 });
    }

    // 2. Verify trusted device identity via SessionRecord and registered Device ownership
    const token = await getToken({
      req,
      secret: process.env.NEXTAUTH_SECRET,
    });
    const sessionId = typeof token?.sessionId === "string" ? token.sessionId : null;

    let sessionBoundDeviceId: string | null = null;
    if (sessionId) {
      const sessionRecord = (await SessionRecord.findOne({
        sessionId,
        userId: user._id,
        isActive: true,
      })
        .select("deviceId")
        .lean()) as any;
      if (sessionRecord?.deviceId) {
        sessionBoundDeviceId = sanitizeDeviceId(sessionRecord.deviceId);
      }
    }

    // Reject spoofed device IDs that conflict with the session's server-bound device
    if (
      sessionBoundDeviceId &&
      requestedDeviceId &&
      requestedDeviceId !== sessionBoundDeviceId
    ) {
      return NextResponse.json({ error: "DEVICE_MISMATCH" }, { status: 403 });
    }

    const verifiedDeviceId = sessionBoundDeviceId || requestedDeviceId;
    if (!verifiedDeviceId) {
      return NextResponse.json({ error: "DEVICE_REQUIRED" }, { status: 400 });
    }

    const registeredDevice = await Device.findOne({
      userId: user._id,
      deviceId: verifiedDeviceId,
      isActive: true,
    })
      .select("_id deviceId")
      .lean();

    if (!registeredDevice) {
      return NextResponse.json({ error: "DEVICE_NOT_REGISTERED" }, { status: 403 });
    }

    // 3. Concurrent Stream Check (scoped to verified server-side device ownership)
    const activeThreshold = new Date(Date.now() - 60000); // 60 sec
    const activeStreamsCount = await ActiveStream.countDocuments({
      userId: user._id,
      lastHeartbeat: { $gt: activeThreshold },
    });

    const limits = { mobile: 1, basic: 2, premium: 4 };
    const maxStreams = (limits as any)[user.subscription] || 0;

    if (activeStreamsCount >= maxStreams) {
      const existing = await ActiveStream.findOne({
        userId: user._id,
        deviceId: verifiedDeviceId,
        lastHeartbeat: { $gt: activeThreshold },
      });
      if (!existing) {
        return NextResponse.json({ error: "STREAM_LIMIT_EXCEEDED" }, { status: 429 });
      }
    }

    // 4. Resolution Mapping
    const resolutions = { mobile: "480p", basic: "1080p", premium: "4K" };
    const allowedResolution = (resolutions as any)[user.subscription] || "480p";

    // 5. Register/Update Stream under the verified deviceId
    await ActiveStream.findOneAndUpdate(
      { userId: user._id, deviceId: verifiedDeviceId },
      { lastHeartbeat: new Date() },
      { upsert: true }
    );

    return NextResponse.json({
      success: true,
      allowedResolution,
      isGracePeriod: user.subscriptionStatus === "past_due",
    });
  } catch (err) {
    console.error("[streaming/check] Error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
