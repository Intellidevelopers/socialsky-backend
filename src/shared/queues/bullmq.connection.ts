import IORedis from 'ioredis';
import { env } from '../../config/env';

export const bullmqConnection = new IORedis(env.REDIS_URI, {
  maxRetriesPerRequest: null,
  retryStrategy(times) {
    const delay = Math.min(times * 500, 2000);
    return delay;
  },
}) as any;
