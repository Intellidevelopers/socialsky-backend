import mongoose, { Schema } from 'mongoose';
import { IPlaybackTelemetry, PLAYBACK_EVENT_TYPES, PLAYBACK_OUTCOMES } from './playback-telemetry.types';

const PlaybackTelemetrySchema = new Schema<IPlaybackTelemetry>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    post: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      required: true,
      index: true,
    },
    eventType: {
      type: String,
      enum: PLAYBACK_EVENT_TYPES,
      required: true,
      index: true,
    },
    sessionId: {
      type: String,
      trim: true,
      maxlength: 120,
      index: true,
    },
    eventId: {
      type: String,
      trim: true,
      maxlength: 160,
    },
    playbackPositionMs: { type: Number, min: 0 },
    watchDurationMs: { type: Number, min: 0, max: 86_400_000 },
    outcome: { type: String, enum: PLAYBACK_OUTCOMES },
    durationMs: { type: Number, min: 0 },
    startupLatencyMs: { type: Number, min: 0 },
    bufferDurationMs: { type: Number, min: 0 },
    rebufferCount: { type: Number, min: 0 },
    bitrate: { type: Number, min: 0 },
    rendition: { type: String, trim: true, maxlength: 80 },
    networkType: { type: String, trim: true, maxlength: 80 },
    cdnProvider: { type: String, trim: true, maxlength: 80 },
    cdnLatencyMs: { type: Number, min: 0 },
    errorCode: { type: String, trim: true, maxlength: 120 },
    errorMessage: { type: String, trim: true, maxlength: 500 },
    playerState: { type: String, trim: true, maxlength: 80 },
    // New events expire by server receipt time. Existing rows have no
    // expiresAt and require a separate retention decision before cleanup.
    expiresAt: { type: Date, default: () => new Date(Date.now() + 14 * 86_400_000) },
    metadata: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    occurredAt: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true }
);

PlaybackTelemetrySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
PlaybackTelemetrySchema.index({ user: 1, eventId: 1 }, { unique: true, sparse: true });
PlaybackTelemetrySchema.index({ post: 1, occurredAt: -1 });
PlaybackTelemetrySchema.index({ eventType: 1, occurredAt: -1 });
PlaybackTelemetrySchema.index({ sessionId: 1, occurredAt: 1 });
PlaybackTelemetrySchema.index({ user: 1, occurredAt: -1 });

export const PlaybackTelemetry = mongoose.model<IPlaybackTelemetry>(
  'PlaybackTelemetry',
  PlaybackTelemetrySchema
);
