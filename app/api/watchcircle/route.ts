import { NextRequest, NextResponse } from 'next/server';
import { connectDB } from '@/lib/db';
import { WatchCircle, WatchParty, CircleStreak } from '@/features/social/models/WatchCircle';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import mongoose from 'mongoose';
import type { Session } from 'next-auth';

// Extend the getServerSession return type
async function getAuthSession(): Promise<Session | null> {
  return getServerSession(authOptions) as Promise<Session | null>;
}

// POST /api/watchcircle/create - Create new Watch Circle
export async function POST(request: NextRequest) {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { name, memberIds } = body || {};

    if (typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json({ error: 'Circle name is required' }, { status: 400 });
    }

    if (name.trim().length > 50) {
      return NextResponse.json({ error: 'Circle name too long (max 50 characters)' }, { status: 400 });
    }

    // Do not allow unilaterally adding arbitrary users without invitation/acceptance.
    if (memberIds !== undefined) {
      if (!Array.isArray(memberIds)) {
        return NextResponse.json({ error: 'memberIds must be an array' }, { status: 400 });
      }
      const hasOtherUsers = memberIds.some(
        (id) => typeof id !== 'string' || id.trim() !== session.user.id
      );
      if (hasOtherUsers) {
        return NextResponse.json(
          { error: 'Other users cannot be added directly without invitation approval' },
          { status: 400 }
        );
      }
    }

    await connectDB();

    // Create watch circle with only the authenticated creator initially.
    const watchCircle = new WatchCircle({
      name: name.trim(),
      members: [
        {
          userId: new mongoose.Types.ObjectId(session.user.id),
          joinedAt: new Date(),
        },
      ],
      createdBy: session.user.id,
    });

    await watchCircle.save();

    // Initialize streak for the circle
    const existingStreak = await CircleStreak.findOne({ circleId: watchCircle._id });
    if (!existingStreak) {
      const streak = new CircleStreak({
        circleId: watchCircle._id,
        currentStreak: 0,
        longestStreak: 0,
        lastWatchDate: null,
      });
      await streak.save();
    }

    // Populate non-sensitive fields only (omit email addresses)
    await watchCircle.populate([
      { path: 'members.userId', select: 'name image' },
      { path: 'createdBy', select: 'name image' },
    ]);

    return NextResponse.json({
      success: true,
      watchCircle,
    });

  } catch (error: any) {
    console.error('Error creating watch circle:', error);
    return NextResponse.json({ error: 'Failed to create watch circle' }, { status: 500 });
  }
}

// GET /api/watchcircle - Get user's watch circles
export async function GET(request: NextRequest) {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const watchCircles = await WatchCircle.find({
      'members.userId': session.user.id,
      isActive: true
    }).populate([
      { path: 'members.userId', select: 'name image' },
      { path: 'createdBy', select: 'name image' }
    ]).sort({ createdAt: -1 });

    // Get streak info for each circle
    const circlesWithStreaks = await Promise.all(
      watchCircles.map(async (circle) => {
        const streak = await CircleStreak.findOne({ circleId: circle._id });
        const activeParty = await WatchParty.findOne({
          circleId: circle._id,
          status: 'active'
        }).populate('movieId');
        
        return {
          ...circle.toObject(),
          streak: streak || { currentStreak: 0, longestStreak: 0, lastWatchDate: null },
          activeParty
        };
      })
    );

    return NextResponse.json({
      success: true,
      watchCircles: circlesWithStreaks
    });

  } catch (error: any) {
    console.error('Error fetching watch circles:', error);
    return NextResponse.json({ error: 'Failed to fetch watch circles' }, { status: 500 });
  }
}
