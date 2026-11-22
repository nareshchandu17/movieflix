import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import { controlDownload } from "@/lib/downloads/engine";

// POST /api/downloads/[id]/control — { action: 'pause'|'resume'|'cancel'|'retry' }
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const body = await request.json().catch(() => null);
    const action = body?.action;

    if (!["pause", "resume", "cancel", "retry"].includes(action)) {
      return NextResponse.json(
        { error: "action must be one of: pause, resume, cancel, retry" },
        { status: 400 }
      );
    }

    const result = await controlDownload(userId, id, action);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[downloads] control error:", error);
    return NextResponse.json({ error: "Failed to control download" }, { status: 500 });
  }
}
