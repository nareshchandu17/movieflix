import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import ReactionClip from '@/features/social/models/ReactionClip';
import { rateLimit } from '@/lib/rateLimit';

const LIKE_RATE_LIMIT = 60;
const LIKE_RATE_WINDOW_MS = 60 * 1000;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid reaction ID' }, { status: 400 });
    }

    const allowed = await rateLimit(
      `reaction-like:${session.user.id}`,
      LIKE_RATE_LIMIT,
      LIKE_RATE_WINDOW_MS
    );
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    await connectDB();

    const userObjectId = new mongoose.Types.ObjectId(session.user.id);

    // Deduplicate likes per authenticated user atomically.
    const updated = await ReactionClip.findOneAndUpdate(
      { _id: id, likedBy: { $ne: userObjectId } },
      {
        $addToSet: { likedBy: userObjectId },
        $inc: { likesCount: 1 },
      },
      { new: true }
    );

    if (updated) {
      return NextResponse.json({
        likes: updated.likesCount,
        alreadyLiked: false,
      });
    }

    const existing = await ReactionClip.findById(id).select('likesCount').lean() as any;
    if (!existing) {
      return NextResponse.json({ error: 'Reaction not found' }, { status: 404 });
    }

    return NextResponse.json({
      likes: existing.likesCount || 0,
      alreadyLiked: true,
    });
  } catch (error) {
    console.error('Failed to like reaction:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
