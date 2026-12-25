import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Profile from '@/features/profile/models/Profile';
import ProfileAnalytics from '@/features/profile/models/ProfileAnalytics';
import WatchHistory from '@/features/history/models/WatchHistory';

const analyticsUpdateSchema = z
  .object({
    mostWatchedGenre: z.string().trim().min(1).max(50).optional(),
    mostWatchedTimeOfDay: z.enum(['morning', 'afternoon', 'evening', 'night']).optional(),
    favoriteActors: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    favoriteDirectors: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    contentPreferences: z
      .object({
        genres: z.record(z.string().max(50), z.union([z.number(), z.string()])).optional(),
        ratings: z.record(z.string().max(20), z.union([z.number(), z.string()])).optional(),
        decades: z.record(z.string().max(20), z.union([z.number(), z.string()])).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ profileId: string }>;
}

export async function GET(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    await connectDB();

    const { profileId } = await params;

    // Verify profile belongs to the authenticated user
    const ownedProfile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    })
      .select('_id')
      .lean();

    if (!ownedProfile) {
      return NextResponse.json(
        { success: false, error: 'Profile not found' },
        { status: 404 }
      );
    }

    let analytics = await ProfileAnalytics.findOne({
      userId: session.user.id,
      profileId,
    });

    if (!analytics) {
      analytics = await initializeAnalytics(session.user.id, profileId);
    }

    const now = new Date();
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const recentHistory = await WatchHistory.find({
      userId: session.user.id,
      profileId,
      createdAt: { $gte: monthStart },
    }).lean();

    const weeklyHistory = recentHistory.filter((item: any) =>
      new Date(item.createdAt) >= weekStart
    );

    const weeklyWatchTime = weeklyHistory.reduce((sum, item) =>
      sum + (item.duration || 0), 0
    ) / 60;

    const monthlyWatchTime = recentHistory.reduce((sum, item) =>
      sum + (item.duration || 0), 0
    ) / 60;

    analytics.weeklyWatchTime = weeklyWatchTime;
    analytics.monthlyWatchTime = monthlyWatchTime;
    analytics.lastActiveAt = new Date();

    await analytics.save();

    return NextResponse.json({
      success: true,
      data: {
        ...analytics.toObject(),
        weeklyWatchTime,
        monthlyWatchTime,
        insights: generateInsights(analytics.toObject()),
      },
    });
  } catch (error: unknown) {
    console.error('GET /api/profiles/analytics/[profileId] error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    await connectDB();

    const { profileId } = await params;

    // Verify profile belongs to the authenticated user
    const ownedProfile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    })
      .select('_id')
      .lean();

    if (!ownedProfile) {
      return NextResponse.json(
        { success: false, error: 'Profile not found' },
        { status: 404 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON body' },
        { status: 400 }
      );
    }

    const parsed = analyticsUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid or disallowed analytics update fields',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const now = new Date();
    const analytics = await ProfileAnalytics.findOneAndUpdate(
      { userId: session.user.id, profileId },
      {
        $set: {
          ...parsed.data,
          lastActiveAt: now,
          updatedAt: now,
        },
        $setOnInsert: {
          userId: session.user.id,
          profileId,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    return NextResponse.json({
      success: true,
      data: analytics,
    });
  } catch (error: unknown) {
    console.error('POST /api/profiles/analytics/[profileId] error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}

async function initializeAnalytics(userId: string, profileId: string) {
  const history = await WatchHistory.find({ userId, profileId }).lean();

  const totalWatchTime = history.reduce((sum, item) => sum + (item.duration || 0), 0) / 60;
  const moviesWatched = history.filter((item) => item.contentType === 'movie').length;
  const seriesWatched = history.filter((item) => item.contentType === 'series').length;
  const episodesWatched = history.filter((item) => item.contentType === 'episode').length;

  const averageSessionDuration = history.length > 0
    ? totalWatchTime / history.length
    : 0;

  const hourCounts: { [key: string]: number } = {};
  history.forEach((item) => {
    const hour = new Date(item.lastWatchedAt).getHours();
    const timeOfDay = getTimeOfDay(hour);
    hourCounts[timeOfDay] = (hourCounts[timeOfDay] || 0) + 1;
  });

  const mostWatchedTimeOfDay = Object.entries(hourCounts)
    .sort(([, a], [, b]) => b - a)[0]?.[0] || 'evening';

  return await ProfileAnalytics.create({
    profileId,
    userId,
    totalWatchTime,
    moviesWatched,
    seriesWatched,
    episodesWatched,
    averageSessionDuration,
    mostWatchedTimeOfDay,
    lastActiveAt: new Date(),
    weeklyWatchTime: 0,
    monthlyWatchTime: 0,
    favoriteActors: [],
    favoriteDirectors: [],
    contentPreferences: {
      genres: {},
      ratings: {},
      decades: {},
    },
  });
}

function getTimeOfDay(hour: number): string {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

function generateInsights(analytics: any) {
  const insights: string[] = [];

  if (analytics.totalWatchTime > 10000) {
    insights.push('Power Viewer - Watched over 160 hours of content');
  }

  if (analytics.averageSessionDuration > 90) {
    insights.push('Binge Watcher - Average session over 90 minutes');
  }

  if (analytics.seriesWatched > analytics.moviesWatched * 2) {
    insights.push('Series Fan - Prefers series over movies');
  }

  if (analytics.mostWatchedTimeOfDay === 'night') {
    insights.push('Night Owl - Most active during late hours');
  }

  return insights;
}
