import mongoose, { Document, Model, Schema } from "mongoose";

export type SessionStatus = "active" | "revoked";
export type SessionRevokedReason =
  | "signout"
  | "signout_all"
  | "device_revoked"
  | "account_disabled"
  | null;

export interface ISessionRecord extends Document {
  sessionId: string;
  userId: mongoose.Types.ObjectId;
  sessionVersion: number;
  deviceId?: string | null;
  status: SessionStatus;
  isActive: boolean;
  expiresAt: Date;
  revokedAt?: Date | null;
  revokedReason?: SessionRevokedReason;
  lastVerifiedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SessionRecordSchema = new Schema<ISessionRecord>(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sessionVersion: {
      type: Number,
      required: true,
      min: 1,
    },
    deviceId: {
      type: String,
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: ["active", "revoked"],
      default: "active",
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokedReason: {
      type: String,
      enum: ["signout", "signout_all", "device_revoked", "account_disabled", null],
      default: null,
    },
    lastVerifiedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

SessionRecordSchema.index({ userId: 1, isActive: 1, status: 1 });
SessionRecordSchema.index({ userId: 1, deviceId: 1, isActive: 1 });
// Enforce at most one active session per (userId, deviceId) atomically in MongoDB
SessionRecordSchema.index(
  { userId: 1, deviceId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isActive: true,
      status: "active",
      deviceId: { $type: "string" },
    },
  }
);

const SessionRecord: Model<ISessionRecord> =
  (mongoose.models.SessionRecord as Model<ISessionRecord>) ||
  mongoose.model<ISessionRecord>("SessionRecord", SessionRecordSchema);

export default SessionRecord;
