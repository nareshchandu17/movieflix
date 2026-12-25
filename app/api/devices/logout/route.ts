import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import { revokeDeviceSession } from "@/features/authentication/services/session";

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
    }

    const deviceId =
      body && typeof body === "object" && "deviceId" in body
        ? (body as { deviceId?: unknown }).deviceId
        : undefined;

    if (typeof deviceId !== "string" || !deviceId.trim()) {
      return NextResponse.json({ error: "deviceId is required" }, { status: 400 });
    }

    const result = await revokeDeviceSession({
      userId: session.user.id,
      deviceId: deviceId.trim(),
    });

    if (!result.revoked) {
      return NextResponse.json(
        { error: "Device or session not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      revokedSessions: result.revokedSessions,
    });
  } catch (err) {
    console.error("POST /api/devices/logout error:", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
