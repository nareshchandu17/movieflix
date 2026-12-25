import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { v2 as cloudinary } from 'cloudinary';
import { authOptions } from '@/features/authentication/services/auth';
import { rateLimit } from '@/lib/rateLimit';

const SIGNATURE_RATE_LIMIT = 20; // signatures per hour per user
const SIGNATURE_RATE_WINDOW_MS = 60 * 60 * 1000;
const ALLOWED_FORMATS = 'mp4,webm,mov';
const UPLOAD_PRESET = 'fan_reactions';

export async function POST() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json(
        { error: 'Video uploads require Cloudinary configuration' },
        { status: 503 }
      );
    }

    const allowed = await rateLimit(
      `upload-signature:${session.user.id}`,
      SIGNATURE_RATE_LIMIT,
      SIGNATURE_RATE_WINDOW_MS
    );
    if (!allowed) {
      return NextResponse.json(
        { error: 'Too many upload signature requests. Please try again later.' },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(SIGNATURE_RATE_WINDOW_MS / 1000)) },
        }
      );
    }

    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
    });

    const timestamp = Math.round(Date.now() / 1000);
    const folder = `MovieFlix/reactions/${session.user.id}`;
    const signature = cloudinary.utils.api_sign_request(
      {
        timestamp,
        folder,
        upload_preset: UPLOAD_PRESET,
        allowed_formats: ALLOWED_FORMATS,
      },
      apiSecret
    );

    return NextResponse.json({
      signature,
      timestamp,
      folder,
      uploadPreset: UPLOAD_PRESET,
      allowedFormats: ALLOWED_FORMATS,
      apiKey,
      cloudName,
    });
  } catch (error) {
    console.error('Error generating cloudinary signature:', error);
    return NextResponse.json(
      { error: 'Failed to generate signature' },
      { status: 500 }
    );
  }
}
