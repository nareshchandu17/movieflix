import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import WatchHistory from '@/features/history/models/WatchHistory';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import { cookies } from 'next/headers';
import Profile from '@/features/profile/models/Profile';

export const dynamic = "force-dynamic";

/**
 * GET /api/history/all - Get complete watch history for the active profile.
 * Replaces the previous demo stub with a real MongoDB-backed implementation.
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
        stats: { totalWatchTime: 0, completedCount: 0, inProgressCount: 0, totalCount: 0 },
        pagination: { page: 1, limit: 50, total: 0, totalPages: 0 },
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
    const limit = parseInt(searchParams.get('limit') || '50');
    const page = parseInt(searchParams.get('page') || '1');
    const contentType = searchParams.get('contentType');
    const sortBy = searchParams.get('sortBy') || 'lastWatchedAt';

    // Build query
    const query: any = { profileId: profile._id };
    if (contentType) {
      query.contentType = contentType;
    }

    // Build sort
    const sortOptions: any = {};
    sortOptions[sortBy] = -1;

    const skip = (page - 1) * limit;

    const [items, totalCount] = await Promise.all([
      WatchHistory.find(query).sort(sortOptions).skip(skip).limit(limit).lean(),
      WatchHistory.countDocuments(query),
    ]);

    // Compute stats
    const allItems = await WatchHistory.find({ profileId: profile._id }).lean();
    const totalWatchTime = allItems.reduce((sum: number, item: any) => sum + (item.watchTime || 0), 0);
    const completedCount = allItems.filter((item: any) => item.completed).length;
    const inProgressCount = allItems.filter((item: any) => !item.completed && item.progress > 0).length;

    return NextResponse.json({
      success: true,
      data: items.map((item: any) => ({
        ...item,
        _id: item._id.toString(),
        progressPercentage: item.duration > 0 ? (item.progress / item.duration) * 100 : 0,
      })),
      stats: {
        totalWatchTime,
        completedCount,
        inProgressCount,
        totalCount,
      },
      pagination: {
        page,
        limit,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    });

  } catch (error) {
    console.error('Failed to fetch watch history:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch watch history' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/history/all - Clear watch history for the active profile.
 */
export async function DELETE(req: NextRequest) {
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
    const olderThan = searchParams.get('olderThan');

    const query: any = { profileId: profile._id };
    if (contentId) query.contentId = contentId;
    if (olderThan) {
      query.lastWatchedAt = { $lt: new Date(Date.now() - parseInt(olderThan) * 1000) };
    }

    const result = await WatchHistory.deleteMany(query);

    return NextResponse.json({
      success: true,
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error('Failed to clear watch history:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to clear watch history' },
      { status: 500 }
    );
  }
}
