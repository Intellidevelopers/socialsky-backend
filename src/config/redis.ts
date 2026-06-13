import { createClient } from 'redis';
import { env } from './env';
import logger from '../shared/logger';

export const redisClient = createClient({
  url: env.REDIS_URI,
  socket: {
    reconnectStrategy(retries) {
      // Exponential backoff with max delay of 2 seconds
      const delay = Math.min(retries * 500, 2000);
      return delay;
    },
  },
});

redisClient.on('error', (err) => logger.error('Redis Client Error', err));

export const connectRedis = async () => {
  try {
    await redisClient.connect();
    logger.info('Connected to Redis');
  } catch (error) {
    logger.error('Error connecting to Redis:', error);
  }
};
