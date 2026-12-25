import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import User from '@/features/authentication/models/User';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const sessionUserId = session?.user?.id;

    if (!sessionUserId || typeof sessionUserId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionUserId)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const user = (await User.findById(sessionUserId)
      .select('_id email googleId password isActive')
      .lean()) as {
      _id: mongoose.Types.ObjectId;
      email?: string;
      googleId?: string;
      password?: string | null;
      isActive?: boolean;
    } | null;

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (user.isActive === false) {
      return NextResponse.json({ error: 'Account is inactive' }, { status: 403 });
    }

    // Google OAuth login email is authoritative and immutable through this endpoint.
    // Accounts without a local password must never bypass verification.
    if (Boolean(user.googleId) || !user.password) {
      return NextResponse.json(
        {
          error:
            'Your login email is managed by Google and cannot be changed here. Update your email in your Google Account and sign in again to sync it.',
        },
        { status: 403 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const currentPassword =
      body && typeof body === 'object' && 'currentPassword' in body
        ? (body as { currentPassword?: unknown }).currentPassword
        : undefined;
    const rawNewEmail =
      body && typeof body === 'object' && 'newEmail' in body
        ? (body as { newEmail?: unknown }).newEmail
        : undefined;

    if (typeof currentPassword !== 'string' || !currentPassword || typeof rawNewEmail !== 'string' || !rawNewEmail) {
      return NextResponse.json(
        { error: 'Current password and new email are required' },
        { status: 400 }
      );
    }

    const newEmail = rawNewEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(newEmail)) {
      return NextResponse.json(
        { error: 'Invalid email format' },
        { status: 400 }
      );
    }

    // Verify local password before allowing any email-change workflow
    const isValidPassword = await bcrypt.compare(currentPassword, user.password);
    if (!isValidPassword) {
      return NextResponse.json(
        { error: 'Current password is incorrect' },
        { status: 400 }
      );
    }

    // Do not change User.email without verified ownership of the new address.
    return NextResponse.json(
      {
        error:
          'Direct email changes are disabled until ownership of the new email address is verified.',
      },
      { status: 403 }
    );
  } catch (error) {
    console.error('Error updating email:', error);
    return NextResponse.json(
      { error: 'Failed to update email' },
      { status: 500 }
    );
  }
}
