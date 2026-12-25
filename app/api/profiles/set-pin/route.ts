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

    const { profileId, pin, currentPin } = await req.json();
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

    // If a PIN is already enabled, require and verify the existing PIN via shared helper.
    if (profile.pinEnabled && profile.pin) {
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
    }

    // Profile schema pre-save hook hashes `pin` with bcrypt
    profile.pin = pin;
    profile.pinEnabled = true;
    profile.pinAttempts = 0;
    profile.pinLockedUntil = null;
    await profile.save();

    return NextResponse.json({ success: true, message: 'PIN set successfully' });
  } catch (error) {
    console.error('POST /api/profiles/set-pin error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
