import { eligiblePushTokens } from '../../modules/notifications-settings/delivery-policy';
import type { ClientSession } from 'mongoose';
import { env } from '../../config/env';
import {
  JOB_PRIORITIES,
  JOB_QUEUES,
  JOB_TYPES,
} from '../../jobs/constants/job-types';
import { jobService } from '../../jobs/services/job.service';
import {
  AnalyticsViewPayload,
  LiveStreamPayload,
  PushNotificationPayload,
  VideoProcessingPayload,
} from '../../jobs/types/job.types';

export type VideoProcessingJob = VideoProcessingPayload;
export type AnalyticsViewJob = AnalyticsViewPayload;
export type LiveStreamJob = LiveStreamPayload;
export type PushNotificationJob = PushNotificationPayload;

const viewFlushDedupeWindowMs = 5000;

export class QueueService {
  async enqueuePushNotification(job: PushNotificationJob): Promise<void> {
    const pushTokens = await eligiblePushTokens(job);
    if (!pushTokens.length) return;
    await jobService.enqueue(JOB_TYPES.SEND_PUSH_NOTIFICATION, { ...job, pushTokens }, {
      queue: env.QUEUES.NOTIFICATION_PROCESSING,
      priority: JOB_PRIORITIES.HIGH,
      maxAttempts: 3,
      dedupeKey: job.eventId ? `push:${job.eventId}` : undefined,
    });
  }

  async enqueueVideoProcessing(
    job: VideoProcessingJob,
    options: { retryCycle?: number; delayMs?: number; session?: ClientSession } = {}
  ): Promise<void> {
    const retrySuffix = options.retryCycle ? `:retry:${options.retryCycle}` : '';
    await jobService.enqueue(JOB_TYPES.TRANSCODE_HLS, job, {
      queue: env.QUEUES.VIDEO_PROCESSING,
      priority: JOB_PRIORITIES.NORMAL,
      maxAttempts: env.JOBS.MEDIA_MAX_ATTEMPTS,
      delayMs: options.delayMs,
      session: options.session,
      dedupeKey: `video:${job.postId}${retrySuffix}`,
      metadata: {
        postId: job.postId,
        userId: job.userId,
        sourceKey: job.sourceKey,
        retryCycle: options.retryCycle ?? 0,
      },
    });
  }

  async enqueueViewFlush(postId: string): Promise<void> {
    const windowKey = Math.floor(Date.now() / viewFlushDedupeWindowMs);
    await jobService.enqueue(JOB_TYPES.FLUSH_VIDEO_VIEWS, { postId }, {
      queue: env.QUEUES.ANALYTICS_PROCESSING,
      priority: JOB_PRIORITIES.NORMAL,
      delayMs: viewFlushDedupeWindowMs,
      dedupeKey: `views:${postId}:${windowKey}`,
      metadata: {
        postId,
        windowMs: viewFlushDedupeWindowMs,
      },
    });
  }

  async scheduleGlobalFeedRefresh(): Promise<void> {
    // Feed refresh has no active handler in the current codebase.
    // Keep the method for compatibility with existing callsites.
  }

  async scheduleTrendingHashtagsRefresh(): Promise<void> {
    const slot = Math.floor(Date.now() / (15 * 60 * 1000)) * 15 * 60 * 1000;
    await jobService.enqueue(JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS, {}, {
      queue: env.QUEUES.TRENDING_HASHTAGS,
      priority: JOB_PRIORITIES.LOW,
      dedupeKey: `recurring:${JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS}:${slot}`,
      availableAt: new Date(slot),
      metadata: {
        recurring: true,
        intervalMs: 15 * 60 * 1000,
      },
    });
  }

  async enqueueLiveAnalytics(streamId: string, jobId = streamId, delayMs = 0): Promise<void> {
    await jobService.enqueue(JOB_TYPES.FLUSH_LIVE_ANALYTICS, { streamId }, {
      queue: env.QUEUES.LIVE_ANALYTICS,
      priority: JOB_PRIORITIES.NORMAL,
      delayMs,
      dedupeKey: `live-analytics:${jobId}`,
      metadata: {
        streamId,
      },
    });
  }

  async enqueueLiveCleanup(streamId: string): Promise<void> {
    await jobService.enqueue(JOB_TYPES.CLEANUP_LIVE_STATE, { streamId }, {
      queue: env.QUEUES.LIVE_CLEANUP,
      priority: JOB_PRIORITIES.LOW,
      dedupeKey: `live-cleanup:${streamId}`,
      metadata: {
        streamId,
      },
    });
  }

  async getMetrics() {
    const metrics = await jobService.getMetrics();

    for (const queue of Object.values(JOB_QUEUES)) {
      if (!metrics[queue]) {
        metrics[queue] = {
          pending: 0,
          processing: 0,
          completed: 0,
          failed: 0,
          dead: 0,
          waiting: 0,
          active: 0,
          delayed: 0,
          paused: 0,
          repeatable: 0,
          oldestWaitingAgeMs: null,
          oldestActiveAgeMs: null,
          latestFailed: null,
        };
      }
    }

    return metrics;
  }
}

export const queueService = new QueueService();
