import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import WatchHistory from '@/features/history/models/WatchHistory';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import { cookies } from 'next/headers';
import { triggerUserEvent } from '@/lib/pusher/server';
import Profile from '@/features/profile/models/Profile';

export const dynamic = "force-dynamic";

/**
 * POST /api/history/progress - Update watch progress for the active profile.
 * Validates profile ownership and persists to MongoDB with Pusher sync.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const cookieStore = await cookies();
    const profileId = cookieStore.get('mf_active_profile')?.value;

    if (!profileId) {
      return NextResponse.json(
        { success: false, error: 'No active profile' },
        { status: 400 }
      );
    }

    await connectDB();

    // Validate profile ownership to prevent cross-profile data leakage
    const profile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    });

    if (!profile) {
      return NextResponse.json(
        { success: false, error: 'Invalid profile for this account' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { contentId, progress, duration, contentType, deviceId, device, quality } = body;

    if (!contentId || progress === undefined || !duration) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields: contentId, progress, duration' },
        { status: 400 }
      );
    }

    // Validate numeric inputs
    const progressNum = Number(progress);
    const durationNum = Number(duration);

    if (isNaN(progressNum) || progressNum < 0) {
      return NextResponse.json(
        { success: false, error: 'Invalid progress value' },
        { status: 400 }
      );
    }

    if (isNaN(durationNum) || durationNum < 1) {
      return NextResponse.json(
        { success: false, error: 'Invalid duration value' },
        { status: 400 }
      );
    }

    // Server-authoritative conflict resolution:
    // Only update if the new progress is greater than the existing progress
    // (prevents a device from "rewinding" another device's progress unintentionally).
    // Exception: if the new progress is 0 (start over), allow it.
    const existing = await WatchHistory.findOne({ profileId: profile._id, contentId });

    if (existing && progressNum > 0 && progressNum < existing.progress) {
      // Another device has progressed further — don't overwrite
      return NextResponse.json({
        success: true,
        data: {
          contentId: existing.contentId,
          progress: existing.progress,
          duration: existing.duration,
          message: 'Progress not updated — a higher progress exists from another device',
        },
      });
    }

    const completed = durationNum > 0 && progressNum >= durationNum * 0.9;

    const updated = await WatchHistory.findOneAndUpdate(
      { profileId: profile._id, contentId },
      {
        $set: {
          contentType: contentType || 'movie',
          progress: progressNum,
          duration: durationNum,
          completed,
          lastWatchedAt: new Date(),
          deviceId: deviceId || 'unknown',
          device: device || 'web',
          quality: quality || 'auto',
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    // Trigger Pusher sync event to other devices on the same user account
    try {
      await triggerUserEvent(session.user.id, 'sync-progress', {
        contentId,
        progress: progressNum,
        duration: durationNum,
        completed,
        contentType: contentType || 'movie',
        deviceId: deviceId || 'unknown',
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      // Pusher may not be configured — log but don't fail the request
      console.warn('Pusher sync event failed (progress):', pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json({
      success: true,
      data: {
        contentId,
        progress: progressNum,
        duration: durationNum,
        completed,
        contentType: contentType || 'movie',
      },
    });
  } catch (error) {
    console.error('Failed to update progress:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to update progress' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/history/progress - Get progress for specific content.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const cookieStore = await cookies();
    const profileId = cookieStore.get('mf_active_profile')?.value;

    if (!profileId) {
      return NextResponse.json(
        { success: false, error: 'No active profile' },
        { status: 400 }
      );
    }

    await connectDB();

    // Validate profile ownership
    const profile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    });

    if (!profile) {
      return NextResponse.json(
        { success: false, error: 'Invalid profile for this account' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const contentId = searchParams.get('contentId');

    if (!contentId) {
      return NextResponse.json(
        { success: false, error: 'Content ID required' },
        { status: 400 }
      );
    }

    const item = await WatchHistory.findOne({ profileId: profile._id, contentId }).lean();

    return NextResponse.json({
      success: true,
      data: item ? {
        contentId: item.contentId,
        progress: item.progress,
        duration: item.duration,
        completed: item.completed,
        contentType: item.contentType,
        lastWatchedAt: item.lastWatchedAt,
      } : null,
    });
  } catch (error) {
    console.error('Failed to get progress:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to get progress' },
      { status: 500 }
    );
  }
}
