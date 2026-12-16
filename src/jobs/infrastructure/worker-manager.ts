import { env } from '../../config/env';
import logger from '../../shared/logger';
import { JOB_TYPES } from '../constants/job-types';
import { defaultJobHandlers } from '../handlers';
import { mongoJobScheduler } from '../scheduler/scheduler';
import { BaseMongoWorker } from '../workers/base.worker';
import { postRepository } from '../../modules/posts/posts.repository';
import { queueService } from '../../shared/queues/queue.service';
import { JobModel } from '../models/job.model';
import { jobService } from '../services/job.service';
import { recoveryPayload } from '../services/video-recovery.service';
import { checkVideoSound } from '../services/video-sound.service';
import { reportWorkerHealth, removeWorkerHealth, WORKER_HEARTBEAT_MS } from '../services/worker-health.service';

export class MongoWorkerManager {
  private readonly workers: BaseMongoWorker[];
  private started = false;
  private healthTimer?: NodeJS.Timeout;
  private maintenance?: Promise<void>;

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
        types: [JOB_TYPES.SEND_PUSH_NOTIFICATION, JOB_TYPES.CHECK_PUSH_RECEIPTS],
        handlers: defaultJobHandlers,
        concurrency: env.JOBS.NOTIFICATION_CONCURRENCY,
      }),
      new BaseMongoWorker({
        name: 'worker-cleanup',
        types: [JOB_TYPES.CLEANUP_LIVE_STATE, JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS, JOB_TYPES.ERASE_ACCOUNT],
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
    await this.tick();
    this.healthTimer = setInterval(() => {
      if (this.maintenance) return;
      this.maintenance = this.tick()
        .catch(() => { logger.warn('[jobs] worker heartbeat or recovery failed'); })
        .finally(() => { this.maintenance = undefined; });
    }, WORKER_HEARTBEAT_MS);
    this.healthTimer.unref();
    this.started = true;
    logger.info('[jobs] MongoDB worker manager started');
  }

  private async tick() {
    await Promise.all([jobService.expireExhaustedClaims(), postRepository.expireVideoDeadlines()]);
    await reportWorkerHealth();
  }

  /** Recover pre-deadline legacy uploads, retaining any selected sound. */
  private async recoverFailedVideoPosts(): Promise<void> {
    const posts = await postRepository.findFailedVideosForAutomaticRetry(
      env.JOBS.MEDIA_AUTO_RETRY_CYCLES,
      env.JOBS.MEDIA_AUTO_RETRY_RECOVERY_BATCH
    );

    let recovered = 0;
    for (const post of posts) {
      try {
        const queued = await JobModel.db.transaction(async session => {
          const sound = post.sound as { audioUrl?: string } | null;
          const payload = recoveryPayload(post, sound?.audioUrl);
          await checkVideoSound(payload, session);
          const retryCycle = await postRepository.queueAutomaticMediaRetry(
            post._id.toString(), env.JOBS.MEDIA_AUTO_RETRY_CYCLES, session, post.mediaRetryCount ?? 0, true
          );
          if (retryCycle === null) return false;
          await queueService.enqueueVideoProcessing(payload, {
            retryCycle,
            delayMs: env.JOBS.MEDIA_AUTO_RETRY_DELAY_MS,
            session,
          });
          return true;
        });
        if (queued) recovered++;
      } catch (error) {
        logger.error('[jobs] failed to requeue recovered video post', {
          postId: post._id.toString(),
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (recovered > 0) logger.info(`[jobs] queued ${recovered} failed video post(s) for recovery`);
  }

  async stop(): Promise<void> {
    if (!this.started) return;

    clearInterval(this.healthTimer);
    await this.maintenance;
    await removeWorkerHealth();
    await mongoJobScheduler.stop();
    await Promise.all(this.workers.map((worker) => worker.stop()));
    this.started = false;
    logger.info('[jobs] MongoDB worker manager stopped');
  }
}

export const mongoWorkerManager = new MongoWorkerManager();
