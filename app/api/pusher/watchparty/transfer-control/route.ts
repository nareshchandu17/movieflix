import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/features/authentication/services/auth";
import connectDB from "@/lib/db";
import WatchPartyRoom from "@/features/watch-party/models/WatchPartyRoom";
import { triggerRoomEvent } from "@/lib/pusher/server";

/**
 * POST /api/pusher/watchparty/transfer-control
 * Allows the host to delegate playback control to another participant,
 * or revoke it (by passing targetUserId: null).
 *
 * Only the host can call this. Only one delegated controller at a time.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const { roomId, targetUserId } = body;

    if (typeof roomId !== "string" || !/^[A-Z0-9]{6,12}$/.test(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
    }

    // targetUserId can be null (revoke) or a string (delegate)
    if (targetUserId !== null && typeof targetUserId !== "string") {
      return NextResponse.json({ error: "Invalid targetUserId" }, { status: 400 });
    }

    await connectDB();

    const room = await WatchPartyRoom.findOne({
      roomId,
      isActive: true,
      "participants.userId": session.user.id,
    });

    if (!room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    // Only the host can transfer control
    if (room.hostId.toString() !== session.user.id) {
      return NextResponse.json({ error: "Forbidden: Only host can transfer playback control" }, { status: 403 });
    }

    if (targetUserId !== null) {
      // Validate target is a participant in the room (and not the host themselves)
      if (targetUserId === session.user.id) {
        return NextResponse.json({ error: "Cannot transfer control to yourself" }, { status: 400 });
      }
      const targetParticipant = room.participants.find((p: any) => p.userId === targetUserId);
      if (!targetParticipant) {
        return NextResponse.json({ error: "Target user is not a participant in this room" }, { status: 400 });
      }
    }

    // Update the room's delegated controller
    const updatedRoom = await WatchPartyRoom.findOneAndUpdate(
      { _id: room._id, isActive: true, hostId: session.user.id },
      { delegatedControllerId: targetUserId },
      { new: true }
    );

    if (!updatedRoom) {
      return NextResponse.json({ error: "Failed to update room" }, { status: 500 });
    }

    // Broadcast the control change to all participants
    const targetParticipant = targetUserId
      ? room.participants.find((p: any) => p.userId === targetUserId)
      : null;

    try {
      await triggerRoomEvent(roomId, "control-transferred", {
        delegatedControllerId: targetUserId,
        delegatedControllerName: targetParticipant?.userName || null,
        hostId: room.hostId.toString(),
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn("Pusher sync event failed (control-transferred):", pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json({
      success: true,
      delegatedControllerId: targetUserId,
      delegatedControllerName: targetParticipant?.userName || null,
    });
  } catch (error) {
    console.error("❌ Transfer control error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
