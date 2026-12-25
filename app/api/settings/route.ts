import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import mongoose from 'mongoose';
import { z } from 'zod';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import AccountSettings from '@/features/authentication/models/AccountSettings';
import User from '@/features/authentication/models/User';
import Subscription from '@/features/payments/models/Subscription';
import PaymentMethod from '@/features/payments/models/PaymentMethod';

const settingsUpdateSchema = z.object({
  profile: z.object({
    firstName: z.string().trim().max(100).optional(),
    lastName: z.string().trim().max(100).optional(),
    phone: z.string().trim().max(30).optional(),
    avatar: z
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
      )
      .optional(),
  }),
  notifications: z.object({
    emailNotifications: z.boolean().optional(),
    pushNotifications: z.boolean().optional(),
    marketingEmails: z.boolean().optional(),
    newReleases: z.boolean().optional(),
    recommendations: z.boolean().optional(),
  }),
  privacy: z.object({
    profileVisibility: z.enum(['public', 'private', 'friends']).optional(),
    watchHistoryVisibility: z.boolean().optional(),
    dataCollection: z.boolean().optional(),
  }),
  appearance: z.object({
    theme: z.enum(['dark', 'light', 'auto']).optional(),
    language: z.string().trim().min(1).max(20).optional(),
    subtitles: z.boolean().optional(),
    autoplay: z.boolean().optional(),
    quality: z.enum(['auto', 'low', 'medium', 'high', 'ultra']).optional(),
  }),
});

type AuthenticatedUser = {
  _id: mongoose.Types.ObjectId;
  email?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  avatar?: string;
  language?: string;
  subscription?: string;
  subscriptionStatus?: string;
  twoFactorEnabled?: boolean;
  isActive?: boolean;
  settings?: Record<string, any>;
};

const QUALITY_TO_MODEL: Record<string, 'Auto' | 'Low' | 'Medium' | 'High' | 'Ultra HD 4K'> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra HD 4K',
};

const QUALITY_FROM_MODEL: Record<string, 'auto' | 'low' | 'medium' | 'high' | 'ultra'> = {
  Auto: 'auto',
  Low: 'low',
  Medium: 'medium',
  High: 'high',
  'Ultra HD 4K': 'ultra',
};

function getDefaultNameParts(user: AuthenticatedUser) {
  const nameParts = (user.name || '').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: user.firstName || nameParts[0] || 'User',
    lastName: user.lastName || nameParts.slice(1).join(' ') || 'Member',
  };
}

function buildDefaultResponse(user: AuthenticatedUser) {
  const { firstName, lastName } = getDefaultNameParts(user);
  return {
    profile: {
      firstName,
      lastName,
      email: user.email || '',
      phone: user.phone || '',
      avatar: user.avatar || '',
    },
    notifications: {
      emailNotifications: true,
      pushNotifications: true,
      marketingEmails: false,
      newReleases: true,
      recommendations: true,
    },
    privacy: {
      profileVisibility: 'public' as const,
      watchHistoryVisibility: true,
      dataCollection: true,
      twoFactorAuth: Boolean(user.twoFactorEnabled),
    },
    appearance: {
      theme: 'dark' as const,
      language: user.language || 'en',
      subtitles: true,
      autoplay: true,
      quality: 'high' as const,
    },
    billing: {
      plan: 'free' as const,
      autoRenew: false,
      paymentMethod: '',
    },
  };
}

async function resolveBillingInfo(user: AuthenticatedUser) {
  const userIdStr = user._id.toString();
  const [subscription, paymentMethod] = await Promise.all([
    Subscription.findOne({ userId: userIdStr, status: 'active' }).lean() as Promise<any>,
    PaymentMethod.findOne({ userId: userIdStr, isDefault: true }).lean() as Promise<any>,
  ]);

  const rawPlan = subscription?.planId || user.subscription || 'none';
  const plan =
    rawPlan === 'basic' || rawPlan === 'premium' || rawPlan === 'ultra'
      ? rawPlan
      : 'free';
  const autoRenew = Boolean(subscription && !subscription.cancelAtPeriodEnd);
  const maskedMethod = paymentMethod?.last4 ? `•••• ${paymentMethod.last4}` : '';

  return {
    plan,
    autoRenew,
    paymentMethod: maskedMethod,
  };
}

function formatSettingsResponse(
  user: AuthenticatedUser,
  accountSettings: any,
  billing: { plan: string; autoRenew: boolean; paymentMethod: string }
) {
  const defaults = buildDefaultResponse(user);
  const userPrefs = user.settings || {};
  const savedPrivacy = userPrefs.privacy || {};
  const savedAppearance = userPrefs.appearance || {};
  const savedNotifications = userPrefs.notifications || {};

  const emailNotifs = accountSettings?.notifications?.email;
  const pushNotifs = accountSettings?.notifications?.push;

  const modelQuality = accountSettings?.playback?.videoQuality;
  const quality =
    (modelQuality && QUALITY_FROM_MODEL[modelQuality]) ||
    savedAppearance.quality ||
    defaults.appearance.quality;

  return {
    profile: {
      firstName: accountSettings?.profile?.firstName ?? defaults.profile.firstName,
      lastName: accountSettings?.profile?.lastName ?? defaults.profile.lastName,
      email: user.email || '',
      phone: accountSettings?.profile?.phone ?? defaults.profile.phone,
      avatar: accountSettings?.profile?.avatar ?? defaults.profile.avatar,
    },
    notifications: {
      emailNotifications:
        typeof savedNotifications.emailNotifications === 'boolean'
          ? savedNotifications.emailNotifications
          : emailNotifs?.continueWatching ?? defaults.notifications.emailNotifications,
      pushNotifications:
        typeof savedNotifications.pushNotifications === 'boolean'
          ? savedNotifications.pushNotifications
          : pushNotifs?.newEpisode ?? defaults.notifications.pushNotifications,
      marketingEmails:
        typeof emailNotifs?.promotions === 'boolean'
          ? emailNotifs.promotions
          : defaults.notifications.marketingEmails,
      newReleases:
        typeof emailNotifs?.newReleases === 'boolean'
          ? emailNotifs.newReleases
          : defaults.notifications.newReleases,
      recommendations:
        typeof savedNotifications.recommendations === 'boolean'
          ? savedNotifications.recommendations
          : pushNotifs?.watchlistUpdates ?? defaults.notifications.recommendations,
    },
    privacy: {
      profileVisibility:
        savedPrivacy.profileVisibility === 'private' ||
        savedPrivacy.profileVisibility === 'friends' ||
        savedPrivacy.profileVisibility === 'public'
          ? savedPrivacy.profileVisibility
          : defaults.privacy.profileVisibility,
      watchHistoryVisibility:
        typeof savedPrivacy.watchHistoryVisibility === 'boolean'
          ? savedPrivacy.watchHistoryVisibility
          : defaults.privacy.watchHistoryVisibility,
      dataCollection:
        typeof savedPrivacy.dataCollection === 'boolean'
          ? savedPrivacy.dataCollection
          : defaults.privacy.dataCollection,
      twoFactorAuth: Boolean(
        user.twoFactorEnabled ?? accountSettings?.security?.twoFactorEnabled
      ),
    },
    appearance: {
      theme:
        savedAppearance.theme === 'light' ||
        savedAppearance.theme === 'auto' ||
        savedAppearance.theme === 'dark'
          ? savedAppearance.theme
          : defaults.appearance.theme,
      language: accountSettings?.language?.display || defaults.appearance.language,
      subtitles:
        typeof savedAppearance.subtitles === 'boolean'
          ? savedAppearance.subtitles
          : accountSettings?.language?.subtitleAutoDetect ?? defaults.appearance.subtitles,
      autoplay:
        typeof accountSettings?.playback?.autoplayNextEpisode === 'boolean'
          ? accountSettings.playback.autoplayNextEpisode
          : defaults.appearance.autoplay,
      quality,
    },
    billing,
  };
}

async function authenticateUser(): Promise<
  | { user: AuthenticatedUser; response?: never }
  | { user?: never; response: NextResponse }
> {
  const session = await getServerSession(authOptions);
  const sessionUserId = session?.user?.id;

  if (!sessionUserId || typeof sessionUserId !== 'string') {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  if (!mongoose.Types.ObjectId.isValid(sessionUserId)) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  await connectDB();

  const user = (await User.findById(sessionUserId)
    .select(
      '_id email name firstName lastName phone avatar language subscription subscriptionStatus twoFactorEnabled isActive settings'
    )
    .lean()) as AuthenticatedUser | null;

  if (!user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  if (user.isActive === false) {
    return {
      response: NextResponse.json({ error: 'Account is inactive' }, { status: 403 }),
    };
  }

  return { user };
}

async function ensureAccountSettings(user: AuthenticatedUser) {
  const existing = await AccountSettings.findOne({ userId: user._id }).lean();
  if (existing) return existing;

  const defaults = getDefaultNameParts(user);
  try {
    const created = await AccountSettings.create({
      userId: user._id,
      profile: {
        firstName: defaults.firstName,
        lastName: defaults.lastName,
        email: user.email || `${user._id.toString()}@unknown.local`,
        phone: user.phone || '',
        avatar: user.avatar || '',
        displayName: user.name || `${defaults.firstName} ${defaults.lastName}`.trim(),
      },
      language: {
        display: user.language || 'en',
        subtitle: user.language || 'en',
        subtitleAutoDetect: true,
      },
      playback: {
        autoplayNextEpisode: true,
        videoQuality: 'High',
      },
    });
    return created.toObject ? created.toObject() : created;
  } catch (error: any) {
    if (error?.code === 11000) {
      return await AccountSettings.findOne({ userId: user._id }).lean();
    }
    throw error;
  }
}

export async function GET() {
  try {
    const auth = await authenticateUser();
    if (auth.response) return auth.response;

    const [accountSettings, billing] = await Promise.all([
      ensureAccountSettings(auth.user),
      resolveBillingInfo(auth.user),
    ]);

    return NextResponse.json({
      settings: formatSettingsResponse(auth.user, accountSettings, billing),
    });
  } catch (error) {
    console.error('Error fetching settings:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await authenticateUser();
    if (auth.response) return auth.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const parsed = settingsUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid settings payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { profile, notifications, privacy, appearance } = parsed.data;
    const { user } = auth;
    const existingSettings = await ensureAccountSettings(user);
    const defaults = getDefaultNameParts(user);

    const accountSetFields: Record<string, any> = {
      'profile.email': user.email || existingSettings?.profile?.email || `${user._id.toString()}@unknown.local`,
    };
    const userSetFields: Record<string, any> = {};

    if (profile.firstName !== undefined) {
      const value = profile.firstName || defaults.firstName;
      accountSetFields['profile.firstName'] = value;
      userSetFields.firstName = value;
    }
    if (profile.lastName !== undefined) {
      const value = profile.lastName || defaults.lastName;
      accountSetFields['profile.lastName'] = value;
      userSetFields.lastName = value;
    }
    if (profile.phone !== undefined) {
      accountSetFields['profile.phone'] = profile.phone;
      userSetFields.phone = profile.phone || undefined;
    }
    if (profile.avatar !== undefined) {
      accountSetFields['profile.avatar'] = profile.avatar;
      userSetFields.avatar = profile.avatar || null;
    }

    if (notifications.emailNotifications !== undefined) {
      accountSetFields['notifications.email.continueWatching'] = notifications.emailNotifications;
      userSetFields['settings.notifications.emailNotifications'] = notifications.emailNotifications;
    }
    if (notifications.pushNotifications !== undefined) {
      accountSetFields['notifications.push.newEpisode'] = notifications.pushNotifications;
      userSetFields['settings.notifications.pushNotifications'] = notifications.pushNotifications;
    }
    if (notifications.marketingEmails !== undefined) {
      accountSetFields['notifications.email.promotions'] = notifications.marketingEmails;
    }
    if (notifications.newReleases !== undefined) {
      accountSetFields['notifications.email.newReleases'] = notifications.newReleases;
    }
    if (notifications.recommendations !== undefined) {
      accountSetFields['notifications.push.watchlistUpdates'] = notifications.recommendations;
      userSetFields['settings.notifications.recommendations'] = notifications.recommendations;
    }

    if (privacy.profileVisibility !== undefined) {
      userSetFields['settings.privacy.profileVisibility'] = privacy.profileVisibility;
    }
    if (privacy.watchHistoryVisibility !== undefined) {
      userSetFields['settings.privacy.watchHistoryVisibility'] = privacy.watchHistoryVisibility;
    }
    if (privacy.dataCollection !== undefined) {
      userSetFields['settings.privacy.dataCollection'] = privacy.dataCollection;
    }

    if (appearance.theme !== undefined) {
      userSetFields['settings.appearance.theme'] = appearance.theme;
    }
    if (appearance.language !== undefined) {
      accountSetFields['language.display'] = appearance.language;
      userSetFields.language = appearance.language;
    }
    if (appearance.subtitles !== undefined) {
      accountSetFields['language.subtitleAutoDetect'] = appearance.subtitles;
      userSetFields['settings.appearance.subtitles'] = appearance.subtitles;
    }
    if (appearance.autoplay !== undefined) {
      accountSetFields['playback.autoplayNextEpisode'] = appearance.autoplay;
    }
    if (appearance.quality !== undefined) {
      accountSetFields['playback.videoQuality'] = QUALITY_TO_MODEL[appearance.quality];
      userSetFields['settings.appearance.quality'] = appearance.quality;
    }

    const updatedAccountSettings = await AccountSettings.findOneAndUpdate(
      { userId: user._id },
      { $set: accountSetFields },
      { new: true }
    ).lean();

    let updatedUser: AuthenticatedUser = user;
    if (Object.keys(userSetFields).length > 0) {
      const savedUser = (await User.findByIdAndUpdate(
        user._id,
        { $set: userSetFields },
        { new: true }
      )
        .select(
          '_id email name firstName lastName phone avatar language subscription subscriptionStatus twoFactorEnabled isActive settings'
        )
        .lean()) as AuthenticatedUser | null;
      if (savedUser) updatedUser = savedUser;
    }

    const billing = await resolveBillingInfo(updatedUser);

    return NextResponse.json({
      message: 'Settings saved successfully',
      settings: formatSettingsResponse(updatedUser, updatedAccountSettings, billing),
    });
  } catch (error) {
    console.error('Error saving settings:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const auth = await authenticateUser();
    if (auth.response) return auth.response;

    const { user } = auth;
    const defaults = getDefaultNameParts(user);

    const resetAccountSettings = await AccountSettings.findOneAndUpdate(
      { userId: user._id },
      {
        $set: {
          'profile.firstName': defaults.firstName,
          'profile.lastName': defaults.lastName,
          'profile.email': user.email || `${user._id.toString()}@unknown.local`,
          'profile.phone': user.phone || '',
          'profile.avatar': user.avatar || '',
          'language.display': 'en',
          'language.subtitle': 'en',
          'language.subtitleAutoDetect': true,
          'playback.autoplayNextEpisode': true,
          'playback.videoQuality': 'High',
          'notifications.email.newReleases': true,
          'notifications.email.continueWatching': true,
          'notifications.email.billingAlerts': true,
          'notifications.email.promotions': false,
          'notifications.push.newEpisode': true,
          'notifications.push.watchlistUpdates': true,
          'notifications.push.friendActivity': true,
          'notifications.push.downloadComplete': true,
        },
      },
      { new: true, upsert: true }
    ).lean();

    const updatedUser = ((await User.findByIdAndUpdate(
      user._id,
      {
        $set: {
          'settings.privacy': {
            profileVisibility: 'public',
            watchHistoryVisibility: true,
            dataCollection: true,
          },
          'settings.appearance': {
            theme: 'dark',
            subtitles: true,
            quality: 'high',
          },
          'settings.notifications': {
            emailNotifications: true,
            pushNotifications: true,
            recommendations: true,
          },
        },
      },
      { new: true }
    )
      .select(
        '_id email name firstName lastName phone avatar language subscription subscriptionStatus twoFactorEnabled isActive settings'
      )
      .lean()) as AuthenticatedUser | null) || user;

    const billing = await resolveBillingInfo(updatedUser);

    return NextResponse.json({
      message: 'Settings reset successfully',
      settings: formatSettingsResponse(updatedUser, resetAccountSettings, billing),
    });
  } catch (error) {
    console.error('Error resetting settings:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
