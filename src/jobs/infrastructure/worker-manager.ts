import { env } from '../../config/env';
import logger from '../../shared/logger';
import { JOB_TYPES } from '../constants/job-types';
import { defaultJobHandlers } from '../handlers';
import { mongoJobScheduler } from '../scheduler/scheduler';
import { BaseMongoWorker } from '../workers/base.worker';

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
    this.started = true;
    logger.info('[jobs] MongoDB worker manager started');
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
