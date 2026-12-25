import { NextRequest, NextResponse } from "next/server";
export const dynamic = "force-dynamic";
import connectDB from "@/lib/db";
import WatchHistory from "@/features/history/models/WatchHistory";
import Profile from "@/features/profile/models/Profile";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import { cookies } from "next/headers";

const ALLOWED_CONTENT_TYPES = new Set(["movie", "series", "episode"]);

// GET user's watch history for the active profile
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const cookieStore = await cookies();
    const profileId = cookieStore.get('mf_active_profile')?.value;

    if (!profileId) {
      return NextResponse.json({ message: "No active profile" }, { status: 400 });
    }

    await connectDB();

    const profile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    })
      .select("_id")
      .lean();

    if (!profile) {
      return NextResponse.json(
        { message: "Invalid profile for this account" },
        { status: 403 }
      );
    }

    const history = await WatchHistory.find({
      profileId: profile._id,
    })
      .select('contentId contentType progress duration completed lastWatchedAt')
      .sort({ lastWatchedAt: -1 })
      .limit(20)
      .lean();

    return NextResponse.json({
      history,
      success: true
    }, { status: 200 });
  } catch (error) {
    console.error("History GET error:", error);
    return NextResponse.json({ message: "Failed to fetch history" }, { status: 500 });
  }
}

// POST update watch history timestamp
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const cookieStore = await cookies();
    const profileId = cookieStore.get('mf_active_profile')?.value;

    if (!profileId) {
      return NextResponse.json({ message: "No active profile" }, { status: 400 });
    }

    const body = await req.json();
    const { contentId, contentType, timestamp, progress, duration } = body ?? {};
    const rawProgress = progress !== undefined ? progress : timestamp;

    if (
      typeof contentId !== "string" ||
      !contentId.trim() ||
      typeof contentType !== "string" ||
      !ALLOWED_CONTENT_TYPES.has(contentType) ||
      rawProgress === undefined
    ) {
      return NextResponse.json({ message: "Missing or invalid required fields" }, { status: 400 });
    }

    const progressNum = Number(rawProgress);
    if (!Number.isFinite(progressNum) || progressNum < 0) {
      return NextResponse.json({ message: "Invalid progress value" }, { status: 400 });
    }

    const durationNum =
      duration !== undefined
        ? Number(duration)
        : Math.max(1, progressNum);

    if (!Number.isFinite(durationNum) || durationNum < 1) {
      return NextResponse.json({ message: "Invalid duration value" }, { status: 400 });
    }

    await connectDB();

    const profile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    })
      .select("_id")
      .lean();

    if (!profile) {
      return NextResponse.json(
        { message: "Invalid profile for this account" },
        { status: 403 }
      );
    }

    const completed = progressNum >= durationNum * 0.9;

    // Use upsert to update if exists, or create if new
    const updatedHistory = await WatchHistory.findOneAndUpdate(
      { profileId: profile._id, contentId: contentId.trim() },
      {
        $set: {
          contentType,
          progress: progressNum,
          duration: durationNum,
          completed,
          lastWatchedAt: new Date(),
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    return NextResponse.json({ message: "History updated", item: updatedHistory }, { status: 200 });
  } catch (error) {
    console.error("History POST error:", error);
    return NextResponse.json({ message: "Failed to update history" }, { status: 500 });
  }
}
