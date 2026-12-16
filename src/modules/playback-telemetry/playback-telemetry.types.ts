import { Types } from 'mongoose';

export const PLAYBACK_EVENT_TYPES = [
  'VIDEO_START_REQUESTED',
  'VIDEO_FIRST_FRAME',
  'VIDEO_PLAYBACK_STARTED',
  'VIDEO_BUFFERING_STARTED',
  'VIDEO_BUFFERING_ENDED',
  'VIDEO_RENDITION_SWITCHED',
  'VIDEO_PLAYBACK_PAUSED',
  'VIDEO_PLAYBACK_RESUMED',
  'VIDEO_PLAYBACK_COMPLETED',
  'VIDEO_PLAYBACK_ERROR',
  'VIDEO_REPLAY',
  'VIDEO_SESSION_ENDED',
] as const;

export const PLAYBACK_OUTCOMES = ['completed', 'skipped', 'before_frame', 'background', 'error'] as const;

export type PlaybackEventType = (typeof PLAYBACK_EVENT_TYPES)[number];

export interface PlaybackTelemetryInput {
  postId: string;
  eventType: PlaybackEventType;
  sessionId?: string;
  eventId?: string;
  playbackPositionMs?: number;
  watchDurationMs?: number;
  outcome?: (typeof PLAYBACK_OUTCOMES)[number];
  durationMs?: number;
  startupLatencyMs?: number;
  bufferDurationMs?: number;
  rebufferCount?: number;
  bitrate?: number;
  rendition?: string;
  networkType?: string;
  cdnProvider?: string;
  cdnLatencyMs?: number;
  errorCode?: string;
  errorMessage?: string;
  playerState?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: string | Date;
}

export interface IPlaybackTelemetry {
  _id?: Types.ObjectId;
  user: Types.ObjectId;
  post: Types.ObjectId;
  eventType: PlaybackEventType;
  sessionId?: string;
  eventId?: string;
  playbackPositionMs?: number;
  watchDurationMs?: number;
  outcome?: (typeof PLAYBACK_OUTCOMES)[number];
  durationMs?: number;
  startupLatencyMs?: number;
  bufferDurationMs?: number;
  rebufferCount?: number;
  bitrate?: number;
  rendition?: string;
  networkType?: string;
  cdnProvider?: string;
  cdnLatencyMs?: number;
  errorCode?: string;
  errorMessage?: string;
  playerState?: string;
  metadata?: Record<string, unknown>;
  occurredAt: Date;
  expiresAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
