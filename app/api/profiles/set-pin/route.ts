import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Profile from '@/features/profile/models/Profile';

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
