import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { Types } from 'mongoose';
import { env } from '../../config/env';
import { redisClient } from '../../config/redis';
import logger from '../logger';
import { cacheKeys } from '../services/cache.service';
import { hlsService } from '../services/hls.service';
import { postRepository } from '../../modules/posts/posts.repository';

const connection = new IORedis(env.REDIS_URI, {
  maxRetriesPerRequest: null,
}) as any;

let workers: Worker[] = [];

const attachWorkerLogging = (worker: Worker, label: string) => {
  worker.on('ready', () => logger.info(`${label} worker ready`));
  worker.on('active', (job) => logger.info(`${label} worker started job ${job.id}:${job.name}`));
  worker.on('completed', (job) => logger.info(`${label} worker completed job ${job.id}:${job.name}`));
  worker.on('failed', (job, error) => {
    logger.error(`${label} worker failed job ${job?.id}:${job?.name}:`, error);
  });
  worker.on('error', (error) => logger.error(`${label} worker error:`, error));
};

export const startWorkers = async () => {
  if (workers.length > 0) {
    logger.info('Background workers already started');
    return workers;
  }

  const videoWorker = new Worker(
    env.QUEUES.VIDEO_PROCESSING,
    async (job) => {
      if (job.name !== 'transcode-hls') return;

      await postRepository.markProcessing(job.data.postId, 'processing');
      const outputPrefix = `posts/reels/${job.data.postId}/hls`;
      const result = await hlsService.processToHls(job.data.sourceUrl, outputPrefix);
      await postRepository.applyVideoProcessingResult(job.data.postId, result);
    },
    { connection }
  );
  attachWorkerLogging(videoWorker, env.QUEUES.VIDEO_PROCESSING);

  const analyticsWorker = new Worker(
    env.QUEUES.ANALYTICS_PROCESSING,
    async (job) => {
      if (job.name !== 'flush-video-views') return;

      const postId = String(job.data.postId);
      const deltaKey = cacheKeys.viewDelta(postId);
      const delta = redisClient.isOpen ? Number(await redisClient.get(deltaKey)) || 0 : 0;

      if (delta > 0) {
        await postRepository.incrementViewsBy(new Types.ObjectId(postId), delta);
        await redisClient.del(deltaKey);
      }
    },
    { connection }
  );
  attachWorkerLogging(analyticsWorker, env.QUEUES.ANALYTICS_PROCESSING);

  const feedWorker = new Worker(
    env.QUEUES.FEED_REFRESH,
    async (job) => {
      if (job.name !== 'refresh-global-feeds') return;
      await postRepository.getGlobalFeed('trending', { page: 1, limit: 50, reelsOnly: true });
      await postRepository.getGlobalFeed('recommended', { page: 1, limit: 50, reelsOnly: true });
      await postRepository.getGlobalFeed('new', { page: 1, limit: 50, reelsOnly: true });
    },
    { connection }
  );
  attachWorkerLogging(feedWorker, env.QUEUES.FEED_REFRESH);

  workers = [videoWorker, analyticsWorker, feedWorker];
  await Promise.all(workers.map((worker) => worker.waitUntilReady()));
  logger.info(`Background workers started: ${workers.map((worker) => worker.name).join(', ')}`);
  return workers;
};

export const stopWorkers = async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  workers = [];
  await connection.quit();
  logger.info('Background workers stopped');
};
