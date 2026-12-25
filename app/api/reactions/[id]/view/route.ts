import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import ReactionClip from '@/features/social/models/ReactionClip';
import { rateLimit } from '@/lib/rateLimit';

const VIEW_DEDUP_WINDOW_MS = 5 * 60 * 1000; // 1 counted view per caller per reaction per 5 mins

function getClientKey(req: NextRequest, userId?: string): string {
  if (userId) return `u:${userId}`;
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = req.headers.get('x-real-ip')?.trim();
  return `ip:${forwarded || realIp || 'unknown'}`;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid reaction ID' }, { status: 400 });
    }

    const session = await getServerSession(authOptions);
    const callerKey = getClientKey(req, session?.user?.id);
    const shouldCount = await rateLimit(
      `reaction-view:${id}:${callerKey}`,
      1,
      VIEW_DEDUP_WINDOW_MS
    );

    await connectDB();

    if (!shouldCount) {
      const existing = await ReactionClip.findById(id).select('viewsCount').lean() as any;
      if (!existing) {
        return NextResponse.json({ error: 'Reaction not found' }, { status: 404 });
      }
      return NextResponse.json({ views: existing.viewsCount || 0, deduplicated: true });
    }

    const reaction = await ReactionClip.findByIdAndUpdate(
      id,
      { $inc: { viewsCount: 1 } },
      { new: true }
    );

    if (!reaction) {
      return NextResponse.json({ error: 'Reaction not found' }, { status: 404 });
    }

    return NextResponse.json({ views: reaction.viewsCount });
  } catch (error) {
    console.error('Failed to view reaction:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
