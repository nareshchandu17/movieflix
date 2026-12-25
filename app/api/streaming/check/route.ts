import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getToken } from "next-auth/jwt";
import { authOptions } from "@/features/authentication/services/auth";
import User from "@/features/authentication/models/User";
import { ActiveStream } from "@/features/history/models/ActiveStream";
import { resolveVerifiedDeviceId } from "@/features/authentication/services/session";
import connectDB from "@/lib/db";

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));

    await connectDB();

    const user = (await User.findById(session.user.id)) as any;
    if (!user || user.isActive === false) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    // 1. Subscription Check
    if (user.subscriptionStatus !== "active" && user.subscriptionStatus !== "past_due") {
      return NextResponse.json({ error: "SUBSCRIPTION_REQUIRED" }, { status: 403 });
    }

    // 2. Strictly require a server-bound deviceId on the caller's active SessionRecord.
    const token = await getToken({
      req,
      secret: process.env.NEXTAUTH_SECRET,
    });
    const deviceCheck = await resolveVerifiedDeviceId({
      userId: session.user.id,
      sessionId: token?.sessionId,
      requestedDeviceId: body?.deviceId,
    });

    if (!deviceCheck.ok) {
      return NextResponse.json(
        { error: deviceCheck.error },
        { status: deviceCheck.status }
      );
    }

    const verifiedDeviceId = deviceCheck.deviceId;

    // 3. Concurrent Stream Check (scoped to verified session-bound device, race-safe)
    const userIdStr = user._id.toString();
    const now = new Date();
    const activeThreshold = new Date(now.getTime() - 60000); // 60 sec

    const limits = { mobile: 1, basic: 2, premium: 4 };
    const maxStreams = (limits as any)[user.subscription] || 0;
    if (maxStreams <= 0) {
      return NextResponse.json({ error: "STREAM_LIMIT_EXCEEDED" }, { status: 429 });
    }

    const existing = await ActiveStream.findOne({
      userId: userIdStr,
      deviceId: verifiedDeviceId,
      lastHeartbeat: { $gt: activeThreshold },
    })
      .select("_id")
      .lean();

    if (existing) {
      // Legitimate re-entry for an already-active verified device
      await ActiveStream.updateOne(
        { _id: existing._id },
        { $set: { lastHeartbeat: now } }
      );
    } else {
      // Claim a candidate stream slot, then deterministically enforce maxStreams
      // using (startedAt, _id) ordering so concurrent requests cannot both win.
      try {
        await ActiveStream.findOneAndUpdate(
          { userId: userIdStr, deviceId: verifiedDeviceId },
          {
            $set: { lastHeartbeat: now },
            $setOnInsert: { startedAt: now },
          },
          { upsert: true, new: true }
        );
      } catch (upsertErr: any) {
        if (upsertErr?.code !== 11000) throw upsertErr;
        await ActiveStream.updateOne(
          { userId: userIdStr, deviceId: verifiedDeviceId },
          { $set: { lastHeartbeat: now } }
        );
      }

      const activeStreams = (await ActiveStream.find({
        userId: userIdStr,
        lastHeartbeat: { $gt: activeThreshold },
      })
        .sort({ startedAt: 1, _id: 1 })
        .select("deviceId")
        .lean()) as Array<{ deviceId: string }>;

      const winners = new Set(
        activeStreams.slice(0, maxStreams).map((s) => s.deviceId)
      );

      if (!winners.has(verifiedDeviceId)) {
        await ActiveStream.deleteOne({
          userId: userIdStr,
          deviceId: verifiedDeviceId,
        });
        return NextResponse.json({ error: "STREAM_LIMIT_EXCEEDED" }, { status: 429 });
      }
    }

    // 4. Resolution Mapping
    const resolutions = { mobile: "480p", basic: "1080p", premium: "4K" };
    const allowedResolution = (resolutions as any)[user.subscription] || "480p";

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
