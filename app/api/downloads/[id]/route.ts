import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import connectDB from "@/lib/db";
import Download from "@/features/downloads/models/Download";
import mongoose from "mongoose";
import { deleteDownload, serializeDownload } from "@/lib/downloads/engine";

async function requireUser() {
  const session = await getServerSession(authOptions);
  return session?.user?.id || null;
}

// GET /api/downloads/[id] — single download
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await requireUser();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    await connectDB();
    const doc = await Download.findOne({ _id: id, userId }).lean();
    if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });

    return NextResponse.json({ success: true, download: serializeDownload(doc) });
  } catch (error) {
    console.error("[downloads] GET [id] error:", error);
    return NextResponse.json({ error: "Failed to load download" }, { status: 500 });
  }
}

// DELETE /api/downloads/[id] — delete download + stored file
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await requireUser();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const result = await deleteDownload(userId, id);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[downloads] DELETE error:", error);
    return NextResponse.json({ error: "Failed to delete download" }, { status: 500 });
  }
}
