import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { connectDB } from '@/lib/db';
import { WatchCircle, WatchParty, CircleStreak, WatchSession } from '@/features/social/models/WatchCircle';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import mongoose from 'mongoose';
import type { Session } from 'next-auth';

// POST /api/watchparty/create - Create new watch party
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions) as Session | null;
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { circleId, movieId, movieTitle, moviePoster } = await request.json();

    if (!circleId || !movieId || !movieTitle) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    if (!mongoose.isValidObjectId(circleId)) {
      return NextResponse.json({ error: 'Invalid circleId' }, { status: 400 });
    }

    await connectDB();

    // Verify caller belongs to the target Watch Circle
    const circle = await WatchCircle.findOne({
      _id: new mongoose.Types.ObjectId(circleId),
      'members.userId': session.user.id,
      isActive: true,
    }).select('_id').lean();

    if (!circle) {
      return NextResponse.json({ error: 'Not authorized for this watch circle' }, { status: 403 });
    }

    // Generate unique room code with collision check
    let roomCode = '';
    let isUnique = false;
    let attempts = 0;
    
    while (!isUnique && attempts < 5) {
      roomCode = generateRoomCode();
      const existing = await WatchParty.findOne({ roomCode, status: 'active' });
      if (!existing) isUnique = true;
      attempts++;
    }

    if (!isUnique) {
      return NextResponse.json({ error: 'Failed to generate a unique room code' }, { status: 500 });
    }
    
    // Create watch party
    const watchParty = await WatchParty.create({
      circleId: new mongoose.Types.ObjectId(circleId),
      movieId,
      movieTitle,
      moviePoster: moviePoster || '',
      hostId: session.user.id,
      participants: [{
        userId: session.user.id,
        joinedAt: new Date(),
        watchDuration: 0,
        completed: false
      }],
      roomCode,
      status: 'active'
    });

    return NextResponse.json({
      success: true,
      watchParty
    });

  } catch (error: any) {
    console.error('Error creating watch party:', error);
    return NextResponse.json({ error: 'Failed to create watch party' }, { status: 500 });
  }
}

// PUT /api/watchparty - Join existing watch party (circle members only)
export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions) as Session | null;
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { roomCode } = await request.json();
    if (!roomCode || typeof roomCode !== 'string') {
      return NextResponse.json({ error: 'Room code is required' }, { status: 400 });
    }

    await connectDB();

    const existingParty = await WatchParty.findOne({ roomCode, status: 'active' })
      .populate({ path: 'circleId', select: 'members isActive' });

    if (!existingParty) {
      return NextResponse.json({ error: 'Watch party not found or not active' }, { status: 404 });
    }

    const circle = existingParty.circleId as any;
    const isCircleMember =
      Boolean(circle && circle.isActive !== false && Array.isArray(circle.members)) &&
      circle.members.some((m: any) => m.userId?.toString() === session.user.id);

    if (!isCircleMember) {
      return NextResponse.json(
        { error: 'Not authorized to join this watch party' },
        { status: 403 }
      );
    }

    const alreadyParticipant = existingParty.participants.some(
      (p: any) => p.userId?.toString() === session.user.id
    );

    if (!alreadyParticipant) {
      existingParty.participants.push({
        userId: session.user.id,
        joinedAt: new Date(),
        watchDuration: 0,
        completed: false,
      });
      await existingParty.save();
    }

    await existingParty.populate({ path: 'participants.userId', select: 'name image' });

    return NextResponse.json({
      success: true,
      watchParty: existingParty,
    });

  } catch (error: any) {
    console.error('Error joining watch party:', error);
    return NextResponse.json({ error: 'Failed to join watch party' }, { status: 500 });
  }
}

// PATCH /api/watchparty - Mark watch session as complete (participants only)
export async function PATCH(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions) as Session | null;
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { watchPartyId, duration, completed } = await request.json();

    if (!watchPartyId || !mongoose.isValidObjectId(watchPartyId)) {
      return NextResponse.json({ error: 'Valid watch party ID is required' }, { status: 400 });
    }

    const safeDuration =
      typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? duration
        : 0;
    const isCompleted = Boolean(completed);

    await connectDB();

    const watchParty = await WatchParty.findById(watchPartyId);
    if (!watchParty) {
      return NextResponse.json({ error: 'Watch party not found' }, { status: 404 });
    }

    // Only actual participants may submit completion or create WatchSession records.
    const participant = watchParty.participants.find(
      (p: any) => p.userId?.toString() === session.user.id
    );

    if (!participant) {
      return NextResponse.json(
        { error: 'Not a participant in this watch party' },
        { status: 403 }
      );
    }

    participant.watchDuration = (participant.watchDuration || 0) + safeDuration;
    participant.completed = isCompleted || participant.completed;

    // If all participants completed, update party status
    const allCompleted = watchParty.participants.every((p: any) => p.completed);
    if (allCompleted) {
      watchParty.status = 'completed';
      watchParty.endTime = new Date();
    }

    await watchParty.save();

    // Create watch session
    const watchSession = new WatchSession({
      userId: session.user.id,
      circleId: watchParty.circleId,
      watchPartyId: watchParty._id,
      duration: safeDuration,
      completed: isCompleted,
      watchDate: new Date(),
    });

    await watchSession.save();

    // Update streak if completed (>= 30 minutes or completed movie)
    if (safeDuration >= 30 || isCompleted) {
      await updateStreak(watchParty.circleId);
    }

    return NextResponse.json({
      success: true,
      watchParty,
      streakUpdated: safeDuration >= 30 || isCompleted,
    });

  } catch (error: any) {
    console.error('Error completing watch session:', error);
    return NextResponse.json({ error: 'Failed to complete watch session' }, { status: 500 });
  }
}

// GET /api/watchparty - Get watch party details
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions) as Session | null;
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const roomCode = searchParams.get('roomCode');

    if (!roomCode) {
      return NextResponse.json({ error: 'Room code is required' }, { status: 400 });
    }

    await connectDB();

    const watchParty = await WatchParty.findOne({
      roomCode,
      status: 'active',
    }).populate([
      { path: 'circleId' },
      { path: 'participants.userId', select: 'name image' },
    ]).lean();

    if (!watchParty) {
      const WatchPartyRoom =
        mongoose.models.WatchPartyRoom ||
        (await import("@/features/watch-party/models/WatchPartyRoom")).default;
      const room = (await WatchPartyRoom.findOne({
        roomId: roomCode,
        isActive: true,
      }).lean()) as any;

      if (!room) {
        return NextResponse.json({ error: 'Watch party not found' }, { status: 404 });
      }

      const isHost = room.hostId?.toString() === session.user.id;
      const isParticipant =
        Array.isArray(room.participants) &&
        room.participants.some((p: any) => p.userId?.toString() === session.user.id);

      if (!isHost && !isParticipant) {
        return NextResponse.json(
          { error: 'Not authorized to access this watch party room' },
          { status: 403 }
        );
      }

      const media = await findRoomMediaDetails(room.movieId);

      return NextResponse.json({
        success: true,
        watchParty: {
          _id: room._id.toString(),
          movieId: room.movieId,
          movieTitle: media?.title || "",
          moviePoster: media?.posterUrl || "",
          movieBackdrop: media?.backdropUrl || "",
          roomCode: room.roomId,
          circleId: null,
          hostId: room.hostId.toString(),
          createdAt: room.createdAt,
          participants: room.participants.map((p: any) => ({
            userId: p.userId,
            userName: p.userName,
            userImage: p.userImage || "",
          })),
          videoUrl: media?.videoUrl || "",
        },
      });
    }

    // Check if user is member of the circle
    const circle = watchParty.circleId as any;
    const isCircleMember =
      Boolean(circle && Array.isArray(circle.members)) &&
      circle.members.some((m: any) => m.userId?.toString() === session.user.id);

    if (!isCircleMember) {
      return NextResponse.json({ error: 'Not authorized to join this watch party' }, { status: 403 });
    }

    const media = await findRoomMediaDetails(String(watchParty.movieId));

    return NextResponse.json({
      success: true,
      watchParty: {
        ...watchParty,
        movieTitle: media?.title || watchParty.movieTitle || "",
        moviePoster: media?.posterUrl || watchParty.moviePoster || "",
        movieBackdrop: media?.backdropUrl || "",
        videoUrl: media?.videoUrl || "",
        createdAt: watchParty.createdAt
      }
    });

  } catch (error: any) {
    console.error('Error fetching watch party:', error);
    return NextResponse.json({ error: 'Failed to fetch watch party' }, { status: 500 });
  }
}

async function findRoomMediaDetails(movieId: string) {
  const filters: Record<string, unknown>[] = [];
  if (mongoose.isValidObjectId(movieId)) {
    filters.push({ _id: new mongoose.Types.ObjectId(movieId) });
  }

  const tmdbId = Number(movieId);
  if (/^\d+$/.test(movieId) && Number.isSafeInteger(tmdbId)) {
    filters.push({ tmdbId });
  }
  if (filters.length === 0) return null;

  const Movie = mongoose.models.Movie || (await import("@/features/movie/models/Movie")).default;
  const Series = mongoose.models.Series || (await import("@/features/series/models/Series")).default;
  const query = { $or: filters };
  const movie = await Movie.findOne(query).lean();
  if (movie) return movie;

  const series = await Series.findOne(query).lean();
  if (!series) return null;

  const firstAvailableEpisode = series.seasons
    ?.flatMap((season: { episodes?: Array<{ videoUrl?: string }> }) => season.episodes || [])
    .find((episode: { videoUrl?: string }) => Boolean(episode.videoUrl?.trim()));

  return {
    ...series,
    videoUrl: firstAvailableEpisode?.videoUrl || "",
  };
}

// Helper function to generate room code
function generateRoomCode(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(crypto.randomInt(chars.length));
  }
  return result;
}

// Helper function to update streak
async function updateStreak(circleId: any) {
  try {
    const streak = await CircleStreak.findOne({ circleId });
    
    if (!streak) {
      // Create new streak if doesn't exist
      const newStreak = new CircleStreak({
        circleId,
        currentStreak: 1,
        longestStreak: 1,
        lastWatchDate: new Date(),
        weeklyWatchCount: 1,
        totalWatchSessions: 1
      });
      await newStreak.save();
      return;
    }

    const now = new Date();
    const lastWatch = streak.lastWatchDate;
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    // Check if watched this week
    if (lastWatch && lastWatch > oneWeekAgo) {
      // Same week - increment weekly count
      streak.weeklyWatchCount += 1;
    } else {
      // New week - reset weekly count, increment streak
      streak.currentStreak += 1;
      streak.weeklyWatchCount = 1;
    }

    streak.lastWatchDate = now;
    streak.totalWatchSessions += 1;

    // Update longest streak
    if (streak.currentStreak > streak.longestStreak) {
      streak.longestStreak = streak.currentStreak;
    }

    await streak.save();

  } catch (error) {
    console.error('Error updating streak:', error);
  }
}
