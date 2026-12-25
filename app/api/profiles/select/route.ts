import { NextRequest, NextResponse } from 'next/server';
export const dynamic = "force-dynamic";
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Profile from '@/features/profile/models/Profile';
import { setActiveProfile } from '@/features/profile/services/active-profile-manager';
import { verifyProfilePin } from '@/features/profile/services/pin';
import { PROFILE_STATE_COOKIE_NAME, signProfileCookie } from '@/lib/profile-cookie';
import { cookies } from 'next/headers';

// PATCH /api/profiles/select — set the active profile cookie
export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const { profileId, pin } = body;

    if (!profileId) {
      return NextResponse.json(
        { success: false, error: 'profileId is required' },
        { status: 400 }
      );
    }

    await connectDB();

    // Verify this profile belongs to the user
    const profile = await Profile.findOne({
      profileId,
      userId: session.user.id,
    });

    if (!profile) {
      return NextResponse.json(
        { success: false, error: 'Profile not found' },
        { status: 404 }
      );
    }

    // Check PIN if profile is protected (centralized verification + shared lockout)
    if (profile.pinEnabled && profile.pin) {
      if (!pin) {
        return NextResponse.json(
          { success: false, error: 'PIN required for this profile', pinRequired: true },
          { status: 403 }
        );
      }

      const verification = await verifyProfilePin(profile, pin, { wrongPinStatus: 403 });
      if (!verification.ok) {
        console.warn(`Failed PIN attempt for profile ${profileId} by user ${session.user.id}`);
        return NextResponse.json(
          {
            success: false,
            error: verification.error,
            pinRequired: true,
            ...(verification.locked ? { locked: true, lockedUntil: verification.lockedUntil, remainingSeconds: verification.remainingSeconds } : {}),
            ...(verification.attemptsRemaining !== undefined ? { attemptsRemaining: verification.attemptsRemaining } : {}),
          },
          { status: verification.status }
        );
      }
    }

    // Store active profile in backend (source of truth)
    await setActiveProfile(session.user.id, profileId);

    // Set cookies for middleware and client access
    const cookieStore = await cookies();
    
    // 1. Core Active Profile Cookie
    cookieStore.set('mf_active_profile', profileId, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    // 2. Kids Mode Flag
    cookieStore.set('mf_profile_kids', profile.isKids ? 'true' : 'false', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    const isSecureProfile = Boolean(profile.pinEnabled && profile.pin);

    // 3. Security & Verification Logic
    if (isSecureProfile) {
      cookieStore.set('mf_profile_secure', 'true', {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
      });
      
      // Since we just validated the PIN, set verified status
      cookieStore.set(`mf_verified_${profileId}`, 'true', {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
      });
    } else {
      cookieStore.set('mf_profile_secure', 'false', {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
      });
      
      // Auto-verify if no PIN is required
      cookieStore.set(`mf_verified_${profileId}`, 'true', {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
      });
    }

    // 4. HMAC-SHA256 signed profile state cookie required by proxy.ts for protected routes
    const signedProfileState = await signProfileCookie({
      profileId,
      verifiedAt: Date.now(),
      secure: isSecureProfile,
    });
    cookieStore.set(PROFILE_STATE_COOKIE_NAME, signedProfileState, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    const serialized = {
      profileId: profile.profileId,
      name: profile.name,
      avatarId: profile.avatarId,
      isKids: profile.isKids,
      color: profile.color,
      maturityRating: profile.maturityRating
    };

    return NextResponse.json({ 
      success: true, 
      profile: serialized,
      message: 'Profile selected successfully'
    });
  } catch (error: unknown) {
    console.error('PATCH /api/profiles/select error:', error);
    const message = error instanceof Error ? error.message : 'Failed to select profile';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
