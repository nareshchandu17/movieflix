import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import AccountSettings from '@/features/authentication/models/AccountSettings';
import User from '@/features/authentication/models/User';
import Subscription from '@/features/payments/models/Subscription';

const avatarUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) =>
      val === '' ||
      val.startsWith('/') ||
      val.startsWith('https://') ||
      val.startsWith('http://'),
    'Invalid avatar URL'
  );

// Explicit allowlist of user-editable fields.
// Security-sensitive fields (userId, profile.email, parentalControls, security.*) are strictly excluded.
const FIELD_SCHEMAS: Record<string, z.ZodTypeAny> = {
  'profile.firstName': z.string().trim().min(1).max(100),
  'profile.lastName': z.string().trim().max(100),
  'profile.phone': z.string().trim().max(30),
  'profile.avatar': avatarUrlSchema,
  'profile.displayName': z.string().trim().max(100),

  'language.display': z.string().trim().min(1).max(50),
  'language.subtitle': z.string().trim().min(1).max(50),
  'language.subtitleAutoDetect': z.boolean(),

  'playback.autoplayNextEpisode': z.boolean(),
  'playback.autoplayPreviews': z.boolean(),
  'playback.skipIntros': z.boolean(),
  'playback.smartDownloads': z.boolean(),
  'playback.videoQuality': z.enum(['Auto', 'Low', 'Medium', 'High', 'Ultra HD 4K']),
  'playback.downloadQuality': z.enum(['Standard', 'High']),

  'subtitles.fontSize': z.enum(['Small', 'Medium', 'Large', 'Extra Large']),
  'subtitles.fontStyle': z.enum(['Default', 'Bold', 'Italic', 'Outlined']),
  'subtitles.textColor': z.enum(['White', 'Yellow', 'Green', 'Cyan']),
  'subtitles.backgroundOpacity': z.number().min(0).max(100),

  'notifications.email.newReleases': z.boolean(),
  'notifications.email.continueWatching': z.boolean(),
  'notifications.email.billingAlerts': z.boolean(),
  'notifications.email.promotions': z.boolean(),
  'notifications.push.newEpisode': z.boolean(),
  'notifications.push.watchlistUpdates': z.boolean(),
  'notifications.push.friendActivity': z.boolean(),
  'notifications.push.downloadComplete': z.boolean(),
};

const SENSITIVE_PROJECTION = '-security.twoFactorSecret -parentalControls.pin';

function flattenAllowedUpdates(
  input: Record<string, unknown>,
  prefix = ''
): { ok: true; setPayload: Record<string, unknown> } | { ok: false; error: string } {
  const setPayload: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(input)) {
    if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return { ok: false, error: `Field "${key}" is not allowed` };
    }

    const path = prefix ? `${prefix}.${key}` : key;

    // Directly allowlisted leaf path (supports dot-notation keys like "profile.phone")
    if (Object.prototype.hasOwnProperty.call(FIELD_SCHEMAS, path)) {
      const parsed = FIELD_SCHEMAS[path].safeParse(value);
      if (!parsed.success) {
        return { ok: false, error: `Invalid value for "${path}"` };
      }
      setPayload[path] = parsed.data;
      continue;
    }

    // Nested plain object: check if any allowlisted path starts with `${path}.`
    const hasNestedAllowed = Object.keys(FIELD_SCHEMAS).some((allowedPath) =>
      allowedPath.startsWith(`${path}.`)
    );

    if (
      hasNestedAllowed &&
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      const nested = flattenAllowedUpdates(value as Record<string, unknown>, path);
      if (!nested.ok) return nested;
      Object.assign(setPayload, nested.setPayload);
      continue;
    }

    return { ok: false, error: `Field "${path}" is not allowed` };
  }

  return { ok: true, setPayload };
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    let settings = await AccountSettings.findOne({ userId: session.user.id })
      .select(SENSITIVE_PROJECTION)
      .populate('userId', 'name email avatar memberSince createdAt')
      .lean();

    if (!settings) {
      const user = await User.findById(session.user.id).select('name email').lean() as any;
      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 401 });
      }

      const nameParts = (user.name || '').trim().split(/\s+/).filter(Boolean);
      const created = await AccountSettings.create({
        userId: session.user.id,
        profile: {
          firstName: nameParts[0] || 'User',
          lastName: nameParts.slice(1).join(' ') || '',
          email: user.email || '',
          displayName: user.name || 'User',
        },
      });

      settings = await AccountSettings.findById(created._id)
        .select(SENSITIVE_PROJECTION)
        .populate('userId', 'name email avatar memberSince createdAt')
        .lean();
    }

    const subscription = await Subscription.findOne({
      userId: session.user.id,
      status: 'active',
    }).lean();

    return NextResponse.json({ success: true, settings, subscription });
  } catch (error) {
    console.error('Error fetching account settings:', error);
    return NextResponse.json(
      { error: 'Failed to fetch account settings' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json({ error: 'Request body must be an object' }, { status: 400 });
    }

    const result = flattenAllowedUpdates(rawBody as Record<string, unknown>);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    if (Object.keys(result.setPayload).length === 0) {
      return NextResponse.json(
        { error: 'No valid settings fields provided' },
        { status: 400 }
      );
    }

    await connectDB();

    const user = await User.findById(session.user.id).select('name email isActive').lean() as any;
    if (!user || user.isActive === false) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const nameParts = (user.name || '').trim().split(/\s+/).filter(Boolean);

    const setOnInsert: Record<string, unknown> = {
      userId: session.user.id,
      'profile.email': user.email || '',
    };
    if (!('profile.firstName' in result.setPayload)) {
      setOnInsert['profile.firstName'] = nameParts[0] || 'User';
    }
    if (!('profile.lastName' in result.setPayload)) {
      setOnInsert['profile.lastName'] = nameParts.slice(1).join(' ') || '';
    }
    if (!('profile.displayName' in result.setPayload)) {
      setOnInsert['profile.displayName'] = user.name || 'User';
    }

    const settings = await AccountSettings.findOneAndUpdate(
      { userId: session.user.id },
      {
        $set: {
          ...result.setPayload,
          updatedAt: new Date(),
        },
        $setOnInsert: setOnInsert,
      },
      { new: true, upsert: true, runValidators: true }
    )
      .select(SENSITIVE_PROJECTION)
      .lean();

    return NextResponse.json({ success: true, settings });
  } catch (error) {
    console.error('Error updating account settings:', error);
    return NextResponse.json(
      { error: 'Failed to update account settings' },
      { status: 500 }
    );
  }
}
