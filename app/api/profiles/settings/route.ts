import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import AccountSettings from '@/features/authentication/models/AccountSettings';
import { hash, compare } from 'bcryptjs';

const MAX_PARENTAL_PIN_ATTEMPTS = 5;
const PARENTAL_PIN_LOCK_MS = 30 * 1000;
const SENSITIVE_PROJECTION =
  '-parentalControls.pin -parentalControls.pinAttempts -parentalControls.pinLockedUntil -security.twoFactorSecret';

function sanitizeSettingsResponse(settingsDoc: any) {
  const obj = typeof settingsDoc?.toObject === 'function' ? settingsDoc.toObject() : { ...settingsDoc };
  if (obj.parentalControls) {
    const { pin, pinAttempts, pinLockedUntil, ...safeParental } = obj.parentalControls;
    obj.parentalControls = { ...safeParental, hasPin: Boolean(pin) };
  }
  if (obj.security) {
    const { twoFactorSecret, ...safeSecurity } = obj.security;
    obj.security = safeSecurity;
  }
  return obj;
}

async function verifyParentalPinWithLockout(settings: any, candidatePin: unknown) {
  const storedPin = settings.parentalControls?.pin;
  if (!storedPin) {
    return { ok: true as const };
  }

  const lockedUntil = settings.parentalControls?.pinLockedUntil
    ? new Date(settings.parentalControls.pinLockedUntil)
    : null;

  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    const remainingSeconds = Math.ceil((lockedUntil.getTime() - Date.now()) / 1000);
    return {
      ok: false as const,
      status: 429,
      locked: true,
      lockedUntil: lockedUntil.toISOString(),
      remainingSeconds,
      error: `Too many failed attempts. Try again in ${remainingSeconds}s.`,
    };
  }

  if (typeof candidatePin !== 'string' || !/^\d{4}$/.test(candidatePin)) {
    return {
      ok: false as const,
      status: 400,
      error: 'A valid 4-digit current PIN is required',
    };
  }

  const isValid = await compare(candidatePin, storedPin);
  if (!isValid) {
    const nextAttempts = (settings.parentalControls.pinAttempts || 0) + 1;
    if (nextAttempts >= MAX_PARENTAL_PIN_ATTEMPTS) {
      const lockUntilDate = new Date(Date.now() + PARENTAL_PIN_LOCK_MS);
      settings.parentalControls.pinAttempts = 0;
      settings.parentalControls.pinLockedUntil = lockUntilDate;
      await settings.save();
      return {
        ok: false as const,
        status: 429,
        locked: true,
        lockedUntil: lockUntilDate.toISOString(),
        remainingSeconds: Math.ceil(PARENTAL_PIN_LOCK_MS / 1000),
        error: 'Too many failed attempts. Parental controls PIN locked for 30 seconds.',
      };
    }

    settings.parentalControls.pinAttempts = nextAttempts;
    await settings.save();
    return {
      ok: false as const,
      status: 403,
      attemptsRemaining: MAX_PARENTAL_PIN_ATTEMPTS - nextAttempts,
      error: 'Current PIN is incorrect',
    };
  }

  if ((settings.parentalControls.pinAttempts || 0) !== 0 || settings.parentalControls.pinLockedUntil != null) {
    settings.parentalControls.pinAttempts = 0;
    settings.parentalControls.pinLockedUntil = null;
    await settings.save();
  }

  return { ok: true as const };
}

// GET /api/profiles/settings - get account settings
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    await connectDB();

    const settings = await AccountSettings.findOne({ userId: session.user.id })
      .select(SENSITIVE_PROJECTION)
      .lean();

    if (!settings) {
      const created = await AccountSettings.create({
        userId: session.user.id,
        profile: {
          firstName: session.user.name?.split(' ')[0] || 'User',
          lastName: session.user.name?.split(' ')[1] || '',
          email: session.user.email || '',
          displayName: session.user.name || 'User',
        },
      });
      return NextResponse.json({
        success: true,
        data: sanitizeSettingsResponse(created),
      });
    }

    return NextResponse.json({
      success: true,
      data: sanitizeSettingsResponse(settings),
    });
  } catch (error: unknown) {
    console.error('GET /api/profiles/settings error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}

// PATCH /api/profiles/settings - update account settings
export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    await connectDB();

    const body = await req.json();
    const { section, data } = body || {};

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return NextResponse.json(
        { success: false, error: 'Invalid settings data' },
        { status: 400 }
      );
    }

    const settings = await AccountSettings.findOne({ userId: session.user.id });
    if (!settings) {
      return NextResponse.json(
        { success: false, error: 'Settings not found' },
        { status: 404 }
      );
    }

    switch (section) {
      case 'parentalControls': {
        const storedPin = settings.parentalControls.pin;
        const currentlyEnabled = Boolean(settings.parentalControls.enabled);
        const isChangingPin = data.pin !== undefined;
        const isDisabling = data.enabled === false;
        const { currentPin, pinAttempts, pinLockedUntil, ...updateData } = data;

        // Require verified current PIN with persistent lockout when disabling or changing PIN.
        if (currentlyEnabled && storedPin && (isChangingPin || isDisabling)) {
          const check = await verifyParentalPinWithLockout(settings, currentPin);
          if (!check.ok) {
            return NextResponse.json(
              {
                success: false,
                error: check.error,
                ...(check.locked
                  ? {
                      locked: true,
                      lockedUntil: check.lockedUntil,
                      remainingSeconds: check.remainingSeconds,
                    }
                  : {}),
                ...(check.attemptsRemaining !== undefined
                  ? { attemptsRemaining: check.attemptsRemaining }
                  : {}),
              },
              { status: check.status }
            );
          }
        }

        if (updateData.pin !== undefined && updateData.pin !== null && updateData.pin !== '') {
          if (typeof updateData.pin !== 'string' || !/^\d{4}$/.test(updateData.pin)) {
            return NextResponse.json(
              { success: false, error: 'PIN must be exactly 4 digits' },
              { status: 400 }
            );
          }
          updateData.pin = await hash(updateData.pin, 10);
          updateData.pinAttempts = 0;
          updateData.pinLockedUntil = null;
        } else if (updateData.pin === null || updateData.pin === '') {
          updateData.pin = undefined;
          updateData.pinAttempts = 0;
          updateData.pinLockedUntil = null;
        }

        settings.parentalControls = {
          ...settings.parentalControls,
          ...updateData,
        };
        break;
      }

      case 'language':
        settings.language = {
          ...settings.language,
          ...data,
        };
        break;

      case 'playback':
        settings.playback = {
          ...settings.playback,
          ...data,
        };
        break;

      case 'subtitles':
        settings.subtitles = {
          ...settings.subtitles,
          ...data,
        };
        break;

      case 'notifications':
        settings.notifications = {
          ...settings.notifications,
          ...data,
        };
        break;

      case 'security': {
        // Explicit allowlist: block twoFactorSecret, lastPasswordChange, and unknown keys.
        const allowedSecurityKeys = new Set(['loginAlerts', 'twoFactorEnabled']);
        for (const key of Object.keys(data)) {
          if (!allowedSecurityKeys.has(key)) {
            return NextResponse.json(
              { success: false, error: `Security field "${key}" cannot be updated directly` },
              { status: 400 }
            );
          }
        }

        if (data.twoFactorEnabled && !settings.security.twoFactorEnabled) {
          return NextResponse.json(
            {
              success: false,
              error: 'Two-factor authentication is managed through your Google account.',
            },
            { status: 501 }
          );
        }

        if (typeof data.loginAlerts === 'boolean') {
          settings.security.loginAlerts = data.loginAlerts;
        }
        break;
      }

      default:
        return NextResponse.json(
          { success: false, error: 'Invalid settings section' },
          { status: 400 }
        );
    }

    await settings.save();

    return NextResponse.json({
      success: true,
      data: sanitizeSettingsResponse(settings),
      message: `${section} settings updated successfully`,
    });
  } catch (error: unknown) {
    console.error('PATCH /api/profiles/settings error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}

// POST /api/profiles/settings - verify parental control PIN with persistent lockout
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    await connectDB();

    const { pin } = await req.json();

    const settings = await AccountSettings.findOne({ userId: session.user.id });
    if (!settings || !settings.parentalControls.enabled) {
      return NextResponse.json(
        { success: false, error: 'Parental controls not enabled' },
        { status: 400 }
      );
    }

    const check = await verifyParentalPinWithLockout(settings, pin);
    if (!check.ok) {
      return NextResponse.json(
        {
          success: false,
          valid: false,
          error: check.error,
          message: check.error,
          ...(check.locked
            ? {
                locked: true,
                lockedUntil: check.lockedUntil,
                remainingSeconds: check.remainingSeconds,
              }
            : {}),
          ...(check.attemptsRemaining !== undefined
            ? { attemptsRemaining: check.attemptsRemaining }
            : {}),
        },
        { status: check.status }
      );
    }

    return NextResponse.json({
      success: true,
      valid: true,
      message: 'PIN verified successfully',
    });
  } catch (error: unknown) {
    console.error('POST /api/profiles/settings/verify-pin error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
