import { env } from '../../config/env';
import logger from '../../shared/logger';
import { JOB_TYPES } from '../constants/job-types';
import { defaultJobHandlers } from '../handlers';
import { mongoJobScheduler } from '../scheduler/scheduler';
import { BaseMongoWorker } from '../workers/base.worker';
import { postRepository } from '../../modules/posts/posts.repository';
import { queueService } from '../../shared/queues/queue.service';

export class MongoWorkerManager {
  private readonly workers: BaseMongoWorker[];
  private started = false;

  constructor() {
    this.workers = [
      new BaseMongoWorker({
        name: 'worker-media',
        types: [JOB_TYPES.TRANSCODE_HLS],
        handlers: defaultJobHandlers,
        concurrency: env.JOBS.MEDIA_CONCURRENCY,
      }),
      new BaseMongoWorker({
        name: 'worker-analytics',
        types: [JOB_TYPES.FLUSH_VIDEO_VIEWS, JOB_TYPES.FLUSH_LIVE_ANALYTICS],
        handlers: defaultJobHandlers,
        concurrency: env.JOBS.ANALYTICS_CONCURRENCY,
      }),
      new BaseMongoWorker({
        name: 'worker-notifications',
        types: [JOB_TYPES.SEND_PUSH_NOTIFICATION],
        handlers: defaultJobHandlers,
        concurrency: env.JOBS.NOTIFICATION_CONCURRENCY,
      }),
      new BaseMongoWorker({
        name: 'worker-cleanup',
        types: [JOB_TYPES.CLEANUP_LIVE_STATE, JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS],
        handlers: defaultJobHandlers,
        concurrency: env.JOBS.CLEANUP_CONCURRENCY,
      }),
    ];
  }

  async start(): Promise<void> {
    if (this.started) return;

    if (env.JOBS.SYSTEM !== 'mongodb') {
      throw new Error(`Unsupported JOB_SYSTEM=${env.JOBS.SYSTEM}. This build expects JOB_SYSTEM=mongodb.`);
    }

    await mongoJobScheduler.start();
    await Promise.all(this.workers.map((worker) => worker.start()));
    await this.recoverFailedVideoPosts();
    this.started = true;
    logger.info('[jobs] MongoDB worker manager started');
  }

  /** Recover failed uploads from a worker outage after the worker is back. */
  private async recoverFailedVideoPosts(): Promise<void> {
    const posts = await postRepository.findFailedVideosForAutomaticRetry(
      env.JOBS.MEDIA_AUTO_RETRY_CYCLES,
      env.JOBS.MEDIA_AUTO_RETRY_RECOVERY_BATCH
    );

    for (const post of posts) {
      const retryCycle = await postRepository.queueAutomaticMediaRetry(
        post._id.toString(),
        env.JOBS.MEDIA_AUTO_RETRY_CYCLES
      );
      if (retryCycle === null) continue;

      try {
        await queueService.enqueueVideoProcessing({
          postId: post._id.toString(),
          userId: post.user.toString(),
          sourceKey: post.storageKey || '',
          sourceUrl: post.originalMediaUrl || post.media?.[0]?.originalUrl || post.mediaUrl || '',
          originalName: '',
          contentType: '',
          isReel: post.isReel,
          soundUrl: null,
          soundVolume: post.audioSettings?.soundVolume ?? 1,
          originalAudioVolume: post.audioSettings?.originalAudioVolume ?? 1,
          textOverlays: post.textOverlays || [],
        }, {
          retryCycle,
          delayMs: env.JOBS.MEDIA_AUTO_RETRY_DELAY_MS,
        });
      } catch (error) {
        logger.error('[jobs] failed to requeue recovered video post', {
          postId: post._id.toString(),
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (posts.length > 0) logger.info(`[jobs] queued ${posts.length} failed video post(s) for recovery`);
  }

  async stop(): Promise<void> {
    if (!this.started) return;

    await mongoJobScheduler.stop();
    await Promise.all(this.workers.map((worker) => worker.stop()));
    this.started = false;
    logger.info('[jobs] MongoDB worker manager stopped');
  }
}

export const mongoWorkerManager = new MongoWorkerManager();
