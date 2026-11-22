import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/features/authentication/services/auth";
import connectDB from "@/lib/db";
import WatchPartyRoom from "@/features/watch-party/models/WatchPartyRoom";
import { triggerRoomEvent } from "@/lib/pusher/server";

/**
 * GET /api/pusher/watchparty/settings?roomId=XXXX
 * Returns current room settings. Visible to all participants.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const roomId = searchParams.get("roomId");
    if (!roomId || !/^[A-Z0-9]{6,12}$/.test(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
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

    return NextResponse.json({
      success: true,
      settings: {
        // Playback
        playbackControl: "host", // always host-controlled
        defaultQuality: room.defaultQuality || "auto",
        // Participants & Permissions
        maxParticipants: room.maxParticipants,
        isPrivate: room.isPrivate,
        // Chat
        chatEnabled: room.chatEnabled !== false, // default true
        // Room Management
        roomLocked: room.roomLocked === true,
        // Meta
        isHost: room.hostId.toString() === session.user.id,
        hostId: room.hostId.toString(),
      },
    });
  } catch (err) {
    console.error("GET /api/pusher/watchparty/settings error:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

/**
 * PATCH /api/pusher/watchparty/settings
 * Updates room settings. Host only.
 * Body: { roomId, ...settingFields }
 */
export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const { roomId, defaultQuality, maxParticipants, isPrivate, password, chatEnabled, roomLocked } = body;

    if (!roomId || !/^[A-Z0-9]{6,12}$/.test(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
    }

    await connectDB();

    const room = await WatchPartyRoom.findOne({
      roomId,
      isActive: true,
    });

    if (!room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    // Only host can change settings
    if (room.hostId.toString() !== session.user.id) {
      return NextResponse.json({ error: "Only the host can change room settings" }, { status: 403 });
    }

    // Validate and apply allowed fields
    const update: Record<string, unknown> = {};

    if (defaultQuality !== undefined) {
      const validQualities = ["auto", "360p", "480p", "720p", "1080p", "4k"];
      if (!validQualities.includes(defaultQuality)) {
        return NextResponse.json({ error: "Invalid quality value" }, { status: 400 });
      }
      update.defaultQuality = defaultQuality;
    }

    if (maxParticipants !== undefined) {
      const n = Number(maxParticipants);
      if (!Number.isInteger(n) || n < 2 || n > 50) {
        return NextResponse.json({ error: "maxParticipants must be between 2 and 50" }, { status: 400 });
      }
      update.maxParticipants = n;
    }

    if (isPrivate !== undefined) {
      update.isPrivate = Boolean(isPrivate);
      if (isPrivate && typeof password === "string" && password.length > 0) {
        update.password = password;
      } else if (!isPrivate) {
        update.password = "";
      }
    }

    if (chatEnabled !== undefined) {
      update.chatEnabled = Boolean(chatEnabled);
    }

    if (roomLocked !== undefined) {
      update.roomLocked = Boolean(roomLocked);
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: "No valid settings provided" }, { status: 400 });
    }

    const updatedRoom = await WatchPartyRoom.findOneAndUpdate(
      { roomId, isActive: true, hostId: session.user.id },
      update,
      { new: true }
    );

    if (!updatedRoom) {
      return NextResponse.json({ error: "Failed to update room settings" }, { status: 500 });
    }

    // Broadcast settings change to all participants
    try {
      await triggerRoomEvent(roomId, "settings-updated", {
        settings: {
          defaultQuality: updatedRoom.defaultQuality || "auto",
          maxParticipants: updatedRoom.maxParticipants,
          isPrivate: updatedRoom.isPrivate,
          chatEnabled: updatedRoom.chatEnabled !== false,
          roomLocked: updatedRoom.roomLocked === true,
        },
        updatedBy: session.user.id,
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn("Pusher sync failed (settings-updated):", pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json({
      success: true,
      settings: {
        defaultQuality: updatedRoom.defaultQuality || "auto",
        maxParticipants: updatedRoom.maxParticipants,
        isPrivate: updatedRoom.isPrivate,
        chatEnabled: updatedRoom.chatEnabled !== false,
        roomLocked: updatedRoom.roomLocked === true,
        isHost: true,
        hostId: updatedRoom.hostId.toString(),
      },
    });
  } catch (err) {
    console.error("PATCH /api/pusher/watchparty/settings error:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

/**
 * DELETE /api/pusher/watchparty/settings (End Watch Party)
 * Marks the room as inactive. Host only.
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { roomId } = await req.json().catch(() => ({}));
    if (!roomId || !/^[A-Z0-9]{6,12}$/.test(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
    }

    await connectDB();

    const room = await WatchPartyRoom.findOne({ roomId, isActive: true });
    if (!room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    if (room.hostId.toString() !== session.user.id) {
      return NextResponse.json({ error: "Only the host can end the watch party" }, { status: 403 });
    }

    await WatchPartyRoom.findOneAndUpdate(
      { roomId, isActive: true, hostId: session.user.id },
      { isActive: false }
    );

    // Notify all participants the room has ended
    try {
      await triggerRoomEvent(roomId, "room-ended", {
        endedBy: session.user.id,
        timestamp: Date.now(),
      });
    } catch (pusherErr) {
      console.warn("Pusher sync failed (room-ended):", pusherErr instanceof Error ? pusherErr.message : pusherErr);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("DELETE /api/pusher/watchparty/settings error:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
