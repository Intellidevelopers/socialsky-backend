import { env } from '../../config/env';
import logger from '../../shared/logger';
import { JOB_PRIORITIES, JOB_TYPES } from '../constants/job-types';
import { jobService } from '../services/job.service';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export class MongoJobScheduler {
  private timer: NodeJS.Timeout | null = null;

  async start(): Promise<void> {
    await this.ensureTrendingHashtagJob();

    this.timer = setInterval(() => {
      this.ensureTrendingHashtagJob().catch((error) => {
        logger.warn('[jobs:scheduler] failed to schedule recurring hashtag job:', error);
      });
    }, env.JOBS.SCHEDULER_INTERVAL_MS);
    this.timer.unref();

    logger.info('[jobs:scheduler] started');
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    logger.info('[jobs:scheduler] stopped');
  }

  async ensureTrendingHashtagJob(referenceDate = new Date()): Promise<void> {
    const slot = Math.floor(referenceDate.getTime() / FIFTEEN_MINUTES_MS) * FIFTEEN_MINUTES_MS;

    await jobService.enqueue(JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS, {}, {
      availableAt: new Date(slot),
      priority: JOB_PRIORITIES.LOW,
      maxAttempts: env.JOBS.MAX_ATTEMPTS,
      dedupeKey: `recurring:${JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS}:${slot}`,
      metadata: {
        recurring: true,
        intervalMs: FIFTEEN_MINUTES_MS,
      },
    });
  }
}

export const mongoJobScheduler = new MongoJobScheduler();
