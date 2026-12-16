import { ClientSession, Types } from 'mongoose';
import { JobPriority, JobType } from '../constants/job-types';

export const JOB_STATUSES = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  DEAD: 'dead',
} as const;

export type JobStatus = typeof JOB_STATUSES[keyof typeof JOB_STATUSES];

export const ALL_JOB_STATUSES = Object.values(JOB_STATUSES) as JobStatus[];

export type VideoProcessingPayload = {
  videoEdit?: import('../../modules/posts/video-edit').VideoEdit;
  postId: string;
  userId: string;
  sourceKey: string;
  sourceUrl: string;
  originalName: string;
  contentType: string;
  isReel: boolean;
  soundId?: string | null;
  soundUrl?: string | null;
  soundVolume?: number;
  originalAudioVolume?: number;
  textOverlays?: unknown[];
};

export type AnalyticsViewPayload = {
  postId: string;
};

export type LiveStreamPayload = {
  streamId: string;
};

export type PushNotificationPayload = {
  eventId?: string;
  pushTokens: string[];
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

export type EmptyPayload = Record<string, never>;

export type JobPayloadMap = {
  'transcode-hls': VideoProcessingPayload;
  'flush-video-views': AnalyticsViewPayload;
  'flush-live-analytics': LiveStreamPayload;
  'erase-account': { receiptId: string };
  'cleanup-live-state': LiveStreamPayload;
  'recompute-trending-hashtags': EmptyPayload;
  'send-push-notification': PushNotificationPayload;
  'check-push-receipts': { ticketIds: string[]; sendJobId: string };
};

export type JobPayload<T extends JobType = JobType> = JobPayloadMap[T];

export type JobRecord<T extends JobType = JobType> = {
  _id?: Types.ObjectId;
  type: T;
  queue: string;
  payload: JobPayload<T>;
  status: JobStatus;
  priority: JobPriority;
  attempts: number;
  maxAttempts: number;
  availableAt: Date;
  lockedAt?: Date | null;
  lockExpiresAt?: Date | null;
  lockedBy?: string | null;
  heartbeatAt?: Date | null;
  completedAt?: Date | null;
  failedAt?: Date | null;
  lastError?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown>;
  expiresAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type JobRecordWithId<T extends JobType = JobType> = JobRecord<T> & {
  _id: Types.ObjectId;
};

export type CreateJobOptions = {
  session?: ClientSession;
  queue?: string;
  priority?: JobPriority;
  availableAt?: Date;
  delayMs?: number;
  maxAttempts?: number;
  dedupeKey?: string;
  metadata?: Record<string, unknown>;
};

export type ClaimJobOptions = {
  workerId: string;
  types?: readonly JobType[];
  leaseMs: number;
};

export type JobHandlerContext = {
  workerId: string;
  heartbeat: () => Promise<void>;
  signal?: AbortSignal;
};

export type JobHandler = (
  job: JobRecordWithId,
  context: JobHandlerContext
) => Promise<void>;
