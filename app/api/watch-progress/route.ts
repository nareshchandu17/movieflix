import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import { WatchProgress } from "@/features/history/models/WatchProgress";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import { triggerUserEvent } from "@/lib/pusher/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/watch-progress - Save watch progress for the authenticated user.
 * Persists to MongoDB and triggers a Pusher sync event to other devices.
 */
export async function POST(request: NextRequest) {
  try {
    // Authenticate every request
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    await dbConnect();

    const {
      userId: bodyUserId,
      mediaId,
      mediaType,
      title,
      backdropPath,
      posterPath,
      timeWatched,
      totalDuration,
    } = await request.json();

    // Enforce ownership: the userId in the body must match the session user
    if (bodyUserId && bodyUserId !== session.user.id) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }

    // Validate required fields
    if (!mediaId || !mediaType || !title || totalDuration === undefined) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    // Server-authoritative conflict resolution:
    // Only update if the new timeWatched is >= existing timeWatched
    // (prevents a device from overwriting a higher progress from another device)
    const existing = await WatchProgress.findOne({
      userId: session.user.id,
      mediaId,
      mediaType,
    });

    if (existing && timeWatched < existing.timeWatched) {
      // Another device has progressed further
      return NextResponse.json(existing, { status: 200 });
    }

    // Find existing watch progress or create new one
    const watchProgress = await WatchProgress.findOneAndUpdate(
      { userId: session.user.id, mediaId, mediaType },
      {
        title,
        backdropPath,
        posterPath,
        timeWatched,
        totalDuration,
        lastWatchedAt: new Date(),
      },
      { upsert: true, new: true, runValidators: true }
    );

    // Trigger Pusher sync event to other devices
    try {
      await triggerUserEvent(session.user.id, "sync-watch-progress", {
        mediaId,
        mediaType,
        title,
        timeWatched,
        totalDuration,
        backdropPath,
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn("Pusher sync event failed (watch-progress):", pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json(watchProgress, { status: 200 });
  } catch (error) {
    console.error("Error saving watch progress:", error);
    return NextResponse.json(
      { error: "Failed to save watch progress" },
      { status: 500 }
    );
  }
}

/**
 * GET /api/watch-progress - Fetch continue-watching list for the authenticated user.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    await dbConnect();

    const searchParams = request.nextUrl.searchParams;
    const requestedUserId = searchParams.get("userId");

    // Enforce ownership
    if (requestedUserId && requestedUserId !== session.user.id) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }

    // Get user's watch progress sorted by most recent
    const watchProgresses = await WatchProgress.find({
      userId: session.user.id,
      // Only include items that haven't been fully watched
      $expr: { $lt: ["$timeWatched", "$totalDuration"] },
    })
      .sort({ lastWatchedAt: -1 })
      .limit(20)
      .lean();

    return NextResponse.json(watchProgresses, { status: 200 });
  } catch (error) {
    console.error("Error fetching watch progress:", error);
    return NextResponse.json(
      { error: "Failed to fetch watch progress" },
      { status: 500 }
    );
  }
}
