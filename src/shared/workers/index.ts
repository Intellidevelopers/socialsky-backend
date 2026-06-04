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

export const startWorkers = () => {
  new Worker(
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

  new Worker(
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

  new Worker(
    env.QUEUES.FEED_REFRESH,
    async (job) => {
      if (job.name !== 'refresh-global-feeds') return;
      await postRepository.getGlobalFeed('trending', { page: 1, limit: 50, reelsOnly: true });
      await postRepository.getGlobalFeed('recommended', { page: 1, limit: 50, reelsOnly: true });
      await postRepository.getGlobalFeed('new', { page: 1, limit: 50, reelsOnly: true });
    },
    { connection }
  );

  logger.info('Background workers started');
};
