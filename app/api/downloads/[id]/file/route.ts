import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import connectDB from "@/lib/db";
import Download from "@/features/downloads/models/Download";
import mongoose from "mongoose";
import { createReadStream } from "fs";
import fsp from "fs/promises";
import { resolveStoragePath } from "@/lib/downloads/storage";

/**
 * GET /api/downloads/[id]/file — stream a COMPLETED download with Range support.
 * Authenticated via session cookie; only the owner can fetch their files.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    await connectDB();
    const doc = await Download.findOne({ _id: id, userId, status: "COMPLETED" }).lean();
    if (!doc || !doc.storagePath) {
      return NextResponse.json({ error: "File not available" }, { status: 404 });
    }

    const abs = await resolveStoragePath(doc.storagePath);
    if (!abs) {
      return NextResponse.json({ error: "File not available" }, { status: 404 });
    }

    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat?.isFile()) {
      return NextResponse.json({ error: "File not available" }, { status: 404 });
    }
    const total = stat.size;
    const mime = doc.mimeType || "video/mp4";
    const range = request.headers.get("range");

    const baseHeaders: Record<string, string> = {
      "Accept-Ranges": "bytes",
      "Content-Type": mime,
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": `inline; filename="${(doc.fileName || "download.mp4").replace(/"/g, "")}"`,
    };

    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const requestedEnd = m[2] ? parseInt(m[2], 10) : total - 1;
        if (isNaN(start) || isNaN(requestedEnd) || start > requestedEnd || start >= total) {
          return new NextResponse(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${total}` },
          });
        }
        const end = Math.min(requestedEnd, total - 1);
        const chunkSize = end - start + 1;
        const stream = createReadStream(abs, { start, end });
        return new NextResponse(streamToWeb(stream) as unknown as BodyInit, {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Content-Length": String(chunkSize),
          },
        });
      }
    }

    const stream = createReadStream(abs);
    return new NextResponse(streamToWeb(stream) as unknown as BodyInit, {
      status: 200,
      headers: { ...baseHeaders, "Content-Length": String(total) },
    });
  } catch (error) {
    console.error("[downloads] file stream error:", error);
    return NextResponse.json({ error: "Failed to stream file" }, { status: 500 });
  }
}

function streamToWeb(stream: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      stream.on("data", (chunk: Buffer) => {
        controller.enqueue(new Uint8Array(chunk));
      });
      stream.on("end", () => controller.close());
      stream.on("error", (err) => controller.error(err));
    },
    cancel() {
      (stream as { destroy?: () => void }).destroy?.();
    },
  });
}
