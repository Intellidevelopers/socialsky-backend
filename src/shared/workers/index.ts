import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { Types } from 'mongoose';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { env } from '../../config/env';
import { redisClient } from '../../config/redis';
import logger from '../logger';
import { cacheKeys } from '../services/cache.service';
import { hlsService } from '../services/hls.service';
import { postRepository } from '../../modules/posts/posts.repository';
import { SocketService } from '../services/socket.service';
import { livestreamService } from '../../modules/livestream/livestream.service';
import { hashtagService } from '../../modules/hashtags/hashtag.service';

const emitVideoProcessing = (userId: string | undefined, payload: Record<string, unknown>) => {
  if (!userId) return;

  SocketService.emitToUser(userId, 'post:video-processing', {
    ...payload,
    updatedAt: new Date().toISOString(),
  });
};

const connection = new IORedis(env.REDIS_URI, {
  maxRetriesPerRequest: null, // Required by BullMQ
  retryStrategy(times) {
    const delay = Math.min(times * 500, 2000);
    return delay;
  },
}) as any;

let workers: Worker[] = [];
const execFileAsync = promisify(execFile);

const assertFfmpegAvailable = async () => {
  const binary = env.HLS.FFMPEG_PATH || 'ffmpeg';

  try {
    const { stdout, stderr } = await execFileAsync(binary, ['-version']);
    const firstLine = (stdout || stderr).split('\n')[0]?.trim();
    logger.info(`FFmpeg available: ${firstLine || binary}`);
  } catch (error) {
    logger.error(`FFmpeg is not available. Install ffmpeg or set FFMPEG_PATH in .env. Tried: ${binary}`);
    throw error;
  }
};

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

  await assertFfmpegAvailable();

  const videoWorker = new Worker(
    env.QUEUES.VIDEO_PROCESSING,
    async (job) => {
      if (job.name !== 'transcode-hls') return;

      try {
        await postRepository.markProcessing(job.data.postId, 'processing');
        emitVideoProcessing(job.data.userId, {
          postId: job.data.postId,
          status: 'processing',
          progress: 80,
        });

        const outputPrefix = job.data.isReel 
          ? `posts/reels/${job.data.postId}/hls`
          : `posts/videos/${job.data.postId}/hls`;
        const result = await hlsService.processToHls(job.data.sourceUrl, outputPrefix);
        const post = await postRepository.applyVideoProcessingResult(job.data.postId, result);

        emitVideoProcessing(job.data.userId, {
          postId: job.data.postId,
          status: 'ready',
          progress: 100,
          playbackUrl: result.playbackUrl,
          thumbnailUrl: result.thumbnailUrl,
          variants: result.variants,
          post,
        });
      } catch (error) {
        await postRepository.markProcessingFailed(job.data.postId);
        emitVideoProcessing(job.data.userId, {
          postId: job.data.postId,
          status: 'failed',
          progress: 100,
          error: error instanceof Error ? error.message : 'Video processing failed',
        });
        throw error;
      }
    },
    { connection, limiter: { max: 1, duration: 1000 } }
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
    { connection, limiter: { max: 5, duration: 1000 } }
  );
  attachWorkerLogging(analyticsWorker, env.QUEUES.ANALYTICS_PROCESSING);

  const feedWorker = new Worker(
    env.QUEUES.FEED_REFRESH,
    async (job) => {
      if (job.name !== 'refresh-global-feeds') return;
      // Create dummy user ID for feed worker (no real user associated)
      const dummyUserId = new Types.ObjectId('000000000000000000000000');
      await postRepository.getGlobalFeed(dummyUserId, 'trending', { page: 1, limit: 50, reelsOnly: true });
      await postRepository.getGlobalFeed(dummyUserId, 'recommended', { page: 1, limit: 50, reelsOnly: true });
      await postRepository.getGlobalFeed(dummyUserId, 'new', { page: 1, limit: 50, reelsOnly: true });
    },
    { connection, limiter: { max: 1, duration: 10000 } }
  );
  attachWorkerLogging(feedWorker, env.QUEUES.FEED_REFRESH);

  const liveAnalyticsWorker = new Worker(
    env.QUEUES.LIVE_ANALYTICS,
    async (job) => {
      if (job.name !== 'flush-live-analytics') return;
      await livestreamService.persistAnalytics(String(job.data.streamId));
    },
    { connection, limiter: { max: 5, duration: 1000 } }
  );
  attachWorkerLogging(liveAnalyticsWorker, env.QUEUES.LIVE_ANALYTICS);

  const liveCleanupWorker = new Worker(
    env.QUEUES.LIVE_CLEANUP,
    async (job) => {
      if (job.name !== 'cleanup-live-state') return;
      await livestreamService.cleanupRedis(String(job.data.streamId));
    },
    { connection, limiter: { max: 5, duration: 1000 } }
  );
  attachWorkerLogging(liveCleanupWorker, env.QUEUES.LIVE_CLEANUP);

  const trendingHashtagsWorker = new Worker(
    env.QUEUES.TRENDING_HASHTAGS,
    async (job) => {
      if (job.name !== 'recompute-trending-hashtags') return;
      await hashtagService.recomputeTrending();
    },
    { connection, limiter: { max: 1, duration: 10000 } }
  );
  attachWorkerLogging(trendingHashtagsWorker, env.QUEUES.TRENDING_HASHTAGS);

  workers = [videoWorker, analyticsWorker, feedWorker, liveAnalyticsWorker, liveCleanupWorker, trendingHashtagsWorker];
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
