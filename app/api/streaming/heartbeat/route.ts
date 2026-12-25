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

    const user = (await User.findById(session.user.id).select("isActive").lean()) as any;
    if (!user || user.isActive === false) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    // Require the same strict session-bound device identity validation as /api/streaming/check.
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

    const stream = await ActiveStream.findOneAndUpdate(
      { userId: session.user.id, deviceId: deviceCheck.deviceId },
      { lastHeartbeat: new Date() },
      { new: true }
    );

    if (!stream) {
      return NextResponse.json({ error: "STREAM_NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[streaming/heartbeat] Error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
