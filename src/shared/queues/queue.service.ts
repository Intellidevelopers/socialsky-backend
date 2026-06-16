import { Queue, JobsOptions } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../../config/env';

const connection = new IORedis(env.REDIS_URI, {
  maxRetriesPerRequest: null, // Required by BullMQ
  retryStrategy(times) {
    const delay = Math.min(times * 500, 2000);
    return delay;
  },
}) as any;

export type VideoProcessingJob = {
  postId: string;
  userId: string;
  sourceKey: string;
  sourceUrl: string;
  originalName: string;
  contentType: string;
  isReel: boolean;
};

export type AnalyticsViewJob = {
  postId: string;
};

export type LiveStreamJob = {
  streamId: string;
};

export class QueueService {
  videoProcessing = new Queue(env.QUEUES.VIDEO_PROCESSING, { connection });
  thumbnailGeneration = new Queue(env.QUEUES.THUMBNAIL_GENERATION, { connection });
  analyticsProcessing = new Queue<AnalyticsViewJob>(env.QUEUES.ANALYTICS_PROCESSING, { connection });
  notificationProcessing = new Queue(env.QUEUES.NOTIFICATION_PROCESSING, { connection });
  feedRefresh = new Queue(env.QUEUES.FEED_REFRESH, { connection });
  liveAnalytics = new Queue<LiveStreamJob>(env.QUEUES.LIVE_ANALYTICS, { connection });
  liveCleanup = new Queue<LiveStreamJob>(env.QUEUES.LIVE_CLEANUP, { connection });
  trendingHashtags = new Queue(env.QUEUES.TRENDING_HASHTAGS, { connection });

  async enqueueVideoProcessing(job: VideoProcessingJob): Promise<void> {
    await this.videoProcessing.add('transcode-hls', job, this.defaultJobOptions(job.postId));
  }

  async enqueueViewFlush(postId: string): Promise<void> {
    await this.analyticsProcessing.add('flush-video-views', { postId }, this.defaultJobOptions(postId));
  }

  async scheduleGlobalFeedRefresh(): Promise<void> {
    const repeat = { pattern: '0 */15 * * * *' }; // Every 15 minutes instead of every 5 minutes
    
    // Clean up all existing repeatable jobs for this queue to avoid duplicates
    const existingJobs = await this.feedRefresh.getRepeatableJobs();
    for (const job of existingJobs) {
      await this.feedRefresh.removeRepeatableByKey(job.key);
    }
    
    // Add the repeatable job
    await this.feedRefresh.add('refresh-global-feeds', {}, { repeat, removeOnComplete: true });
  }

  async scheduleTrendingHashtagsRefresh(): Promise<void> {
    const repeat = { pattern: '0 */15 * * * *' }; // Every 15 minutes
    
    // Clean up existing jobs
    const existingJobs = await this.trendingHashtags.getRepeatableJobs();
    for (const job of existingJobs) {
      await this.trendingHashtags.removeRepeatableByKey(job.key);
    }
    
    await this.trendingHashtags.add('recompute-trending-hashtags', {}, { repeat, removeOnComplete: true });
  }

  async enqueueLiveAnalytics(streamId: string): Promise<void> {
    await this.liveAnalytics.add('flush-live-analytics', { streamId }, this.defaultJobOptions(streamId));
  }

  async enqueueLiveCleanup(streamId: string): Promise<void> {
    await this.liveCleanup.add('cleanup-live-state', { streamId }, this.defaultJobOptions(streamId));
  }

  private defaultJobOptions(jobId: string): JobsOptions {
    return {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    };
  }
}

export const queueService = new QueueService();
