import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import { rateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const UPLOAD_RATE_LIMIT = 10; // uploads per hour per user
const UPLOAD_RATE_WINDOW_MS = 60 * 60 * 1000;
const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
]);

async function getConfiguredCloudinary() {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }

  const cloudinary = (await import('cloudinary')).v2;
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
  });

  return cloudinary;
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const allowed = await rateLimit(
      `reactions-upload:${session.user.id}`,
      UPLOAD_RATE_LIMIT,
      UPLOAD_RATE_WINDOW_MS
    );
    if (!allowed) {
      return NextResponse.json(
        { error: 'Upload limit reached. Please try again later.' },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(UPLOAD_RATE_WINDOW_MS / 1000)) },
        }
      );
    }

    const formData = await request.formData();
    const file = formData.get('video') as File | null;

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ error: 'No video file provided' }, { status: 400 });
    }

    if (file.size <= 0) {
      return NextResponse.json({ error: 'Video file is empty' }, { status: 400 });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'File size exceeds 10MB limit' }, { status: 400 });
    }

    if (!ALLOWED_VIDEO_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Unsupported video format. Allowed: MP4, WebM, MOV, OGG.' },
        { status: 400 }
      );
    }

    const cloudinary = await getConfiguredCloudinary();
    if (!cloudinary) {
      return NextResponse.json(
        { error: 'Video uploads require Cloudinary configuration' },
        { status: 503 }
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const uploadResult = await new Promise<{ secure_url: string }>((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          resource_type: 'video',
          folder: `MovieFlix/reactions/${session.user.id}`,
          format: 'mp4',
          quality: 'auto',
          fetch_format: 'auto',
        },
        (error, result) => {
          if (error || !result?.secure_url) {
            reject(error || new Error('Cloudinary upload did not return a URL'));
            return;
          }

          resolve({ secure_url: result.secure_url });
        }
      );

      uploadStream.end(buffer);
    });

    return NextResponse.json({ url: uploadResult.secure_url });
  } catch (error: any) {
    console.error('[API /reactions/upload] Error:', error.message || error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
