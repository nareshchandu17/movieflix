import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import {
  getUserPreferences,
  upsertUserPreferences,
} from "@/lib/downloads/engine";

const DEFAULTS = {
  quality: "Auto",
  wifiOnly: true,
  autoDeleteWatched: true,
  smartDownloads: false,
  smartCleanup: true,
  travelModeAutoDetect: false,
  downloadRecommendations: false,
  mobileDataQualityCap: false,
};

// GET /api/downloads/preferences
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const prefs = await getUserPreferences(userId);
    return NextResponse.json({ success: true, preferences: prefs || DEFAULTS });
  } catch (error) {
    console.error("[downloads] prefs GET error:", error);
    return NextResponse.json({ error: "Failed to load preferences" }, { status: 500 });
  }
}

// PUT /api/downloads/preferences
export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    // Type-check values loosely — model schema enforces enums where needed
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body)) {
      if (typeof v === "boolean" || typeof v === "string" || typeof v === "number") {
        sanitized[k] = v;
      }
    }

    const prefs = await upsertUserPreferences(userId, sanitized);
    return NextResponse.json({ success: true, preferences: prefs });
  } catch (error) {
    console.error("[downloads] prefs PUT error:", error);
    return NextResponse.json({ error: "Failed to save preferences" }, { status: 500 });
  }
}
