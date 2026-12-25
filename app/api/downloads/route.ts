import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import connectDB from "@/lib/db";
import Download from "@/features/downloads/models/Download";
import {
  createDownload,
  getDownloadStats,
  getUserPreferences,
  recoverInterruptedDownloads,
  serializeDownload,
} from "@/lib/downloads/engine";
import { DEFAULT_USER_QUOTA_BYTES, MAX_CONCURRENT_DOWNLOADS } from "@/lib/downloads/config";

async function requireUser() {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) return null;
  return userId;
}

// GET /api/downloads — list user's downloads + stats + preferences
export async function GET() {
  try {
    const userId = await requireUser();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await connectDB();
    await recoverInterruptedDownloads();

    const [docs, stats, prefs] = await Promise.all([
      Download.find({ userId }).sort({ createdAt: -1 }).lean(),
      getDownloadStats(userId),
      getUserPreferences(userId),
    ]);

    return NextResponse.json({
      success: true,
      downloads: docs.map(serializeDownload),
      stats,
      preferences: prefs || {
        quality: "Auto",
        wifiOnly: true,
        autoDeleteWatched: true,
        smartDownloads: false,
        smartCleanup: true,
        travelModeAutoDetect: false,
        downloadRecommendations: false,
        mobileDataQualityCap: false,
      },
      limits: {
        quotaBytes: DEFAULT_USER_QUOTA_BYTES,
        maxConcurrent: MAX_CONCURRENT_DOWNLOADS,
      },
    });
  } catch (error) {
    console.error("[downloads] GET error:", error);
    return NextResponse.json({ error: "Failed to load downloads" }, { status: 500 });
  }
}

// POST /api/downloads — create a download job
export async function POST(request: NextRequest) {
  try {
    const userId = await requireUser();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    // Lightweight metadata-only sync for browser IndexedDB offline downloads (zero video bytes).
    if (body.mode === "offline-meta") {
      const movieId = typeof body.movieId === "string" ? body.movieId.trim() : "";
      const title = typeof body.title === "string" ? body.title.trim().slice(0, 300) : "";
      const allocatedMB = Number(body.allocatedMB);
      const previewSizeBytes = Number(body.previewSizeBytes ?? 0);

      if (
        !movieId ||
        movieId.length > 64 ||
        !title ||
        !Number.isFinite(allocatedMB) ||
        allocatedMB < 450 ||
        allocatedMB > 1850
      ) {
        return NextResponse.json(
          { error: "Valid movieId, title, and allocatedMB are required" },
          { status: 400 }
        );
      }

      await connectDB();

      const contentKey = `movie:${movieId}`;
      const posterPath = typeof body.posterPath === "string" ? body.posterPath.slice(0, 500) : "";
      const posterUrl = posterPath
        ? posterPath.startsWith("http")
          ? posterPath
          : `https://image.tmdb.org/t/p/w500${posterPath}`
        : "";
      const completedAt =
        typeof body.downloadedAt === "string" && !Number.isNaN(Date.parse(body.downloadedAt))
          ? new Date(body.downloadedAt)
          : new Date();
      const releaseYear =
        typeof body.releaseYear === "number" && Number.isInteger(body.releaseYear)
          ? body.releaseYear
          : undefined;

      const doc = await Download.findOneAndUpdate(
        { userId, contentKey, sourceType: "remote" },
        {
          $set: {
            contentType: "movie",
            contentId: movieId,
            contentKey,
            title,
            posterUrl,
            year: releaseYear,
            quality: "Offline Preview",
            status: "COMPLETED",
            sourceType: "remote",
            sourceUrl: "",
            localSourcePath: "",
            fileName: "offline-preview.mp4",
            mimeType: "video/mp4",
            storagePath: "",
            tempPath: "",
            expectedBytes: Math.round(allocatedMB * 1024 * 1024),
            downloadedBytes: Number.isFinite(previewSizeBytes) && previewSizeBytes >= 0 ? Math.round(previewSizeBytes) : 0,
            progress: 100,
            speedBps: 0,
            etaSeconds: 0,
            completedAt,
          },
        },
        { upsert: true, new: true }
      ).lean();

      return NextResponse.json(
        { success: true, created: true, download: serializeDownload(doc) },
        { status: 201 }
      );
    }

    const { contentType, contentId, title } = body;
    if (
      !["movie", "series", "episode"].includes(contentType) ||
      !contentId ||
      typeof contentId !== "string" ||
      !title ||
      typeof title !== "string"
    ) {
      return NextResponse.json(
        { error: "contentType ('movie'|'series'|'episode'), contentId and title are required" },
        { status: 400 }
      );
    }

    if (contentType === "episode" && (!body.seasonNumber || !body.episodeNumber)) {
      return NextResponse.json(
        { error: "seasonNumber and episodeNumber are required for episode downloads" },
        { status: 400 }
      );
    }

    const { download, created } = await createDownload(userId, {
      contentType,
      contentId,
      title: title.slice(0, 300),
      subtitle: typeof body.subtitle === "string" ? body.subtitle.slice(0, 300) : undefined,
      posterUrl: typeof body.posterUrl === "string" ? body.posterUrl.slice(0, 1000) : undefined,
      year: typeof body.year === "number" ? body.year : undefined,
      seasonNumber: typeof body.seasonNumber === "number" ? body.seasonNumber : undefined,
      episodeNumber: typeof body.episodeNumber === "number" ? body.episodeNumber : undefined,
      episodeTitle: typeof body.episodeTitle === "string" ? body.episodeTitle.slice(0, 300) : undefined,
      quality: typeof body.quality === "string" ? body.quality.slice(0, 50) : undefined,
      autoQueued: body.autoQueued === true,
    });

    return NextResponse.json(
      { success: true, created, download: serializeDownload(download) },
      { status: created ? 201 : 200 }
    );
  } catch (error) {
    console.error("[downloads] POST error:", error);
    return NextResponse.json({ error: "Failed to create download" }, { status: 500 });
  }
}

// DELETE /api/downloads?movieId=XXX — remove lightweight offline metadata record for the authenticated user
export async function DELETE(request: NextRequest) {
  try {
    const userId = await requireUser();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const movieId = (searchParams.get("movieId") || "").trim();
    if (!movieId || movieId.length > 64) {
      return NextResponse.json({ error: "Valid movieId query parameter is required" }, { status: 400 });
    }

    await connectDB();

    const result = await Download.deleteMany({
      userId,
      contentKey: `movie:${movieId}`,
      sourceType: "remote",
    });

    return NextResponse.json({
      success: true,
      deletedCount: result.deletedCount || 0,
    });
  } catch (error) {
    console.error("[downloads] DELETE error:", error);
    return NextResponse.json({ error: "Failed to delete download metadata" }, { status: 500 });
  }
}
