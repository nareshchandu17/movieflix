import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import mongoose from 'mongoose';
import { z } from 'zod';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import User from '@/features/authentication/models/User';
import Subscription from '@/features/payments/models/Subscription';
import PaymentMethod from '@/features/payments/models/PaymentMethod';
import Profile from '@/features/profile/models/Profile';
import Device from '@/features/authentication/models/Device';
import NotificationPreference from '@/features/settings/models/NotificationPreference';

const ALLOWED_NOTIFICATION_CATEGORIES = [
  'billing',
  'account',
  'marketing',
  'releases',
] as const;

const accountUpdateSchema = z.object({
  profile: z
    .object({
      firstName: z.string().trim().min(1).max(100).optional(),
      lastName: z.string().trim().min(1).max(100).optional(),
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
    })
    .optional(),
  notifications: z
    .record(z.enum(ALLOWED_NOTIFICATION_CATEGORIES), z.boolean())
    .optional(),
  subscription: z.unknown().optional(),
});

const accountCreateSchema = z.object({
  paymentMethod: z
    .object({
      type: z.enum(['card', 'upi', 'paypal', 'bank']),
      brand: z.string().trim().max(50).optional(),
      last4: z
        .string()
        .regex(/^\d{4}$/, 'last4 must be 4 digits')
        .optional(),
      expiry: z.string().trim().max(10).optional(),
      isDefault: z.boolean().optional(),
    })
    .optional(),
  profile: z
    .object({
      name: z.string().trim().min(2).max(20),
      avatarId: z.string().trim().min(1).max(100),
      isKids: z.boolean().optional(),
      color: z.string().trim().max(20).optional(),
      maturityRating: z.enum(['G', 'PG', 'PG-13', 'R', 'TV-MA']).optional(),
      language: z.string().trim().min(2).max(20).optional(),
    })
    .optional(),
  device: z
    .object({
      deviceName: z.string().trim().min(1).max(100),
      deviceType: z.enum(['mobile', 'tablet', 'web', 'tv', 'desktop']),
      deviceInfo: z
        .object({
          userAgent: z.string().max(300).optional(),
          platform: z.string().max(100).optional(),
          browser: z.string().max(100).optional(),
          os: z.string().max(100).optional(),
          screenResolution: z.string().max(50).optional(),
          language: z.string().max(20).optional(),
          timezone: z.string().max(64).optional(),
        })
        .optional(),
    })
    .optional(),
});

type AuthenticatedUser = {
  _id: mongoose.Types.ObjectId;
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  avatar?: string;
  memberSince?: Date;
  settings?: Record<string, any>;
  isActive?: boolean;
  isVerified?: boolean;
};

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
      '_id email firstName lastName phone avatar memberSince settings isActive isVerified'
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

export async function GET() {
  try {
    const auth = await authenticateUser();
    if (auth.response) return auth.response;

    const { user } = auth;
    const userIdStr = user._id.toString();

    const [subscription, paymentMethods, profiles, devices, notifications] =
      await Promise.all([
        Subscription.findOne({ userId: userIdStr }).lean(),
        PaymentMethod.find({ userId: userIdStr }).lean(),
        Profile.find({ userId: userIdStr })
          .select('-pin -pinAttempts -pinLockedUntil')
          .lean(),
        Device.find({ userId: user._id }).lean(),
        NotificationPreference.find({ userId: userIdStr }).lean(),
      ]);

    return NextResponse.json({
      user: {
        id: user._id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        avatar: user.avatar,
        memberSince: user.memberSince,
        settings: user.settings,
        isActive: user.isActive,
        isVerified: user.isVerified,
      },
      subscription,
      paymentMethods,
      profiles,
      devices,
      notifications,
    });
  } catch (error) {
    console.error('Error fetching account data:', error);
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

    const parsed = accountUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid update payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const data = parsed.data;

    if (data.subscription !== undefined) {
      return NextResponse.json(
        { error: 'Subscription entitlements cannot be modified directly' },
        { status: 403 }
      );
    }

    if (!data.profile && !data.notifications) {
      return NextResponse.json(
        { error: 'No permitted fields provided for update' },
        { status: 400 }
      );
    }

    const { user } = auth;
    const userIdStr = user._id.toString();

    if (data.profile) {
      const profileSetFields: Record<string, any> = { updatedAt: new Date() };
      if (data.profile.firstName !== undefined) {
        profileSetFields.firstName = data.profile.firstName;
      }
      if (data.profile.lastName !== undefined) {
        profileSetFields.lastName = data.profile.lastName;
      }
      if (data.profile.phone !== undefined) {
        profileSetFields.phone = data.profile.phone;
      }
      if (data.profile.avatar !== undefined) {
        profileSetFields.avatar = data.profile.avatar || null;
      }

      await User.findOneAndUpdate(
        { _id: user._id },
        { $set: profileSetFields },
        { new: true }
      );
    }

    if (data.notifications) {
      for (const [category, isEnabled] of Object.entries(data.notifications)) {
        await NotificationPreference.findOneAndUpdate(
          { userId: userIdStr, category },
          { $set: { isEnabled } },
          { new: true, upsert: true }
        );
      }
    }

    return NextResponse.json({
      message: 'Account updated successfully',
      success: true,
    });
  } catch (error) {
    console.error('Error updating account:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateUser();
    if (auth.response) return auth.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const parsed = accountCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid request payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (!data.paymentMethod && !data.profile && !data.device) {
      return NextResponse.json(
        { error: 'No permitted resource provided' },
        { status: 400 }
      );
    }

    const { user } = auth;
    const userIdStr = user._id.toString();
    const created: Record<string, any> = {};

    if (data.paymentMethod) {
      const pm = await PaymentMethod.create({
        userId: userIdStr,
        type: data.paymentMethod.type,
        brand: data.paymentMethod.brand,
        last4: data.paymentMethod.last4,
        expiry: data.paymentMethod.expiry,
        isDefault: data.paymentMethod.isDefault ?? false,
      });
      created.paymentMethod = pm;
    }

    if (data.profile) {
      const prof = await Profile.create({
        profileId: crypto.randomUUID(),
        userId: userIdStr,
        name: data.profile.name,
        avatarId: data.profile.avatarId,
        isKids: data.profile.isKids ?? false,
        color: data.profile.color ?? '#E50914',
        maturityRating: data.profile.maturityRating ?? 'TV-MA',
        language: data.profile.language ?? 'en-US',
      });
      const safeProfile = prof.toObject ? prof.toObject() : { ...prof };
      delete (safeProfile as any).pin;
      created.profile = safeProfile;
    }

    if (data.device) {
      const dev = await Device.create({
        userId: user._id,
        deviceId: crypto.randomUUID(),
        deviceName: data.device.deviceName,
        deviceType: data.device.deviceType,
        deviceInfo: data.device.deviceInfo || {},
      });
      created.device = dev;
    }

    return NextResponse.json(
      {
        message: 'Item added successfully',
        success: true,
        created,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error adding item:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateUser();
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type');
    const id = searchParams.get('id');

    if (!type || !id) {
      return NextResponse.json(
        { error: 'Missing type or id parameter' },
        { status: 400 }
      );
    }

    const { user } = auth;
    const userIdStr = user._id.toString();
    let result: { deletedCount?: number };

    switch (type) {
      case 'paymentMethod': {
        if (!mongoose.Types.ObjectId.isValid(id)) {
          return NextResponse.json(
            { error: 'Invalid payment method id' },
            { status: 400 }
          );
        }
        result = await PaymentMethod.deleteOne({
          _id: new mongoose.Types.ObjectId(id),
          userId: userIdStr,
        });
        break;
      }

      case 'profile': {
        const filter = mongoose.Types.ObjectId.isValid(id)
          ? {
              userId: userIdStr,
              $or: [{ profileId: id }, { _id: new mongoose.Types.ObjectId(id) }],
            }
          : { userId: userIdStr, profileId: id };
        result = await Profile.deleteOne(filter);
        break;
      }

      case 'device': {
        const filter = mongoose.Types.ObjectId.isValid(id)
          ? {
              userId: user._id,
              $or: [{ deviceId: id }, { _id: new mongoose.Types.ObjectId(id) }],
            }
          : { userId: user._id, deviceId: id };
        result = await Device.deleteOne(filter);
        break;
      }

      default:
        return NextResponse.json({ error: 'Invalid type parameter' }, { status: 400 });
    }

    if (!result.deletedCount) {
      return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
    }

    return NextResponse.json({
      message: 'Item deleted successfully',
      success: true,
    });
  } catch (error) {
    console.error('Error deleting item:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
