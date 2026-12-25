import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import WatchHistory from '@/features/history/models/WatchHistory';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import { cookies } from 'next/headers';
import Profile from '@/features/profile/models/Profile';

export const dynamic = "force-dynamic";

/**
 * GET /api/history/continue - Get continue watching items for the active profile.
 * Validates that the profile belongs to the authenticated user.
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
      return NextResponse.json({
        success: true,
        data: [],
        message: 'No active profile selected',
      });
    }

    await connectDB();

    // Validate profile ownership to prevent cross-profile data leakage
    const profile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    });

    if (!profile) {
      return NextResponse.json({
        success: false,
        error: 'Invalid profile for this account',
      }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const limit = parseInt(searchParams.get('limit') || '20');
    const includeCompleted = searchParams.get('includeCompleted') === 'true';

    // Build query for continue watching
    const query: any = {
      profileId: profile._id,
      progress: { $gt: 0 }, // Only show items with actual progress
    };

    if (!includeCompleted) {
      query.completed = false;
    }

    const items = await WatchHistory.find(query)
      .sort({ lastWatchedAt: -1 })
      .limit(Math.min(limit, 50))
      .lean();

    // Enrich with computed fields
    const enrichedItems = items.map((item: any) => ({
      ...item,
      _id: item._id.toString(),
      progressPercentage: item.duration > 0 ? (item.progress / item.duration) * 100 : 0,
      timeRemaining: item.duration > 0 ? Math.max(0, item.duration - item.progress) : 0,
      formattedProgress: formatTime(item.progress),
      formattedDuration: formatTime(item.duration),
      formattedTimeRemaining: formatTime(item.duration > 0 ? Math.max(0, item.duration - item.progress) : 0),
    }));

    return NextResponse.json({
      success: true,
      data: enrichedItems,
      count: enrichedItems.length,
    });

  } catch (error) {
    console.error('Failed to get continue watching:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to get continue watching' },
      { status: 500 }
    );
  }
}

function formatTime(seconds: number): string {
  if (!seconds || seconds <= 0) return '0:00';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${minutes}:${secs.toString().padStart(2, '0')}`;
}
