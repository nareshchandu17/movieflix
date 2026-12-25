import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { compare } from 'bcryptjs';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Profile from '@/features/profile/models/Profile';

const MAX_ATTEMPTS = 5;
const LOCK_DURATION_MS = 30 * 1000;

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { profileId, pin } = await req.json();
    if (!profileId || typeof profileId !== 'string') {
      return NextResponse.json({ success: false, error: 'profileId is required' }, { status: 400 });
    }
    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      return NextResponse.json({ success: false, error: 'PIN must be exactly 4 digits' }, { status: 400 });
    }

    await connectDB();

    const profile = await Profile.findOne({ profileId, userId: session.user.id });
    if (!profile) {
      return NextResponse.json({ success: false, error: 'Profile not found' }, { status: 404 });
    }
    if (!profile.pinEnabled || !profile.pin) {
      return NextResponse.json({ success: true });
    }

    if (profile.pinLockedUntil && profile.pinLockedUntil.getTime() > Date.now()) {
      const remainingSeconds = Math.ceil((profile.pinLockedUntil.getTime() - Date.now()) / 1000);
      return NextResponse.json(
        {
          success: false,
          locked: true,
          lockedUntil: profile.pinLockedUntil.toISOString(),
          remainingSeconds,
          error: `Too many attempts. Try again in ${remainingSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const isValid = await compare(pin, profile.pin);
    if (!isValid) {
      const nextAttempts = (profile.pinAttempts || 0) + 1;
      if (nextAttempts >= MAX_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
        profile.pinAttempts = 0;
        profile.pinLockedUntil = lockUntil;
        await profile.save();
        return NextResponse.json(
          {
            success: false,
            locked: true,
            lockedUntil: lockUntil.toISOString(),
            remainingSeconds: Math.ceil(LOCK_DURATION_MS / 1000),
            error: 'Too many attempts. Profile locked for 30 seconds.',
          },
          { status: 429 }
        );
      }

      profile.pinAttempts = nextAttempts;
      await profile.save();
      return NextResponse.json(
        {
          success: false,
          attemptsRemaining: MAX_ATTEMPTS - nextAttempts,
          error: 'Incorrect PIN. Try again.',
        },
        { status: 400 }
      );
    }

    profile.pinAttempts = 0;
    profile.pinLockedUntil = null;
    await profile.save();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('POST /api/profiles/verify-pin error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
