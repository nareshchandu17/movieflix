import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Profile from '@/features/profile/models/Profile';
import { verifyProfilePin } from '@/features/profile/services/pin';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { profileId, currentPin } = await req.json();
    if (!profileId || typeof profileId !== 'string') {
      return NextResponse.json({ success: false, error: 'profileId is required' }, { status: 400 });
    }
    if (typeof currentPin !== 'string' || !/^\d{4}$/.test(currentPin)) {
      return NextResponse.json({ success: false, error: 'Current 4-digit PIN is required' }, { status: 400 });
    }

    await connectDB();

    const profile = await Profile.findOne({ profileId, userId: session.user.id });
    if (!profile) {
      return NextResponse.json({ success: false, error: 'Profile not found' }, { status: 404 });
    }
    if (!profile.pinEnabled || !profile.pin) {
      return NextResponse.json({ success: false, error: 'PIN is not enabled for this profile' }, { status: 400 });
    }

    const verification = await verifyProfilePin(profile, currentPin, { wrongPinStatus: 403 });
    if (!verification.ok) {
      return NextResponse.json(
        {
          success: false,
          error: verification.error,
          ...(verification.locked ? { locked: true, lockedUntil: verification.lockedUntil, remainingSeconds: verification.remainingSeconds } : {}),
          ...(verification.attemptsRemaining !== undefined ? { attemptsRemaining: verification.attemptsRemaining } : {}),
        },
        { status: verification.status }
      );
    }

    profile.pin = undefined;
    profile.pinEnabled = false;
    profile.pinAttempts = 0;
    profile.pinLockedUntil = null;
    await profile.save();

    return NextResponse.json({ success: true, message: 'PIN removed successfully' });
  } catch (error) {
    console.error('POST /api/profiles/remove-pin error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
