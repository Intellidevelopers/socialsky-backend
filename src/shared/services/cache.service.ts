import { redisClient } from '../../config/redis';
import { env } from '../../config/env';
import logger from '../logger';

export const cacheKeys = {
  feed: (userId: string, cursor: string | null, limit: number, reelsOnly: boolean, type = 'personal') =>
    `feed:v2:${type}:${userId}:${cursor || 'start'}:${limit}:${reelsOnly ? 'reels' : 'posts'}`,
  globalFeed: (type: 'trending' | 'recommended' | 'new', userId: string, cursor: string | null, limit: number) =>
    `feed:v2:global:${type}:${userId}:${cursor || 'start'}:${limit}`,
  post: (id: string) => `video:${id}`,
  stats: (id: string) => `stats:${id}`,
  viewDedup: (postId: string, userId: string) => `views:dedupe:${postId}:${userId}`,
  viewDelta: (postId: string) => `views:delta:${postId}`,
};

export class CacheService {
  async getJson<T>(key: string): Promise<T | null> {
    if (!redisClient.isOpen) return null;

    try {
      const value = await redisClient.get(key);
      return value ? (JSON.parse(value) as T) : null;
    } catch (error) {
      logger.error(`Redis get failed for ${key}:`, error);
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds = env.METADATA_CACHE_TTL_SECONDS): Promise<void> {
    if (!redisClient.isOpen) return;

    try {
      await redisClient.setEx(key, ttlSeconds, JSON.stringify(value));
    } catch (error) {
      logger.error(`Redis set failed for ${key}:`, error);
    }
  }

  async del(keys: string[]): Promise<void> {
    if (!redisClient.isOpen || keys.length === 0) return;

    try {
      await redisClient.del(keys);
    } catch (error) {
      logger.error('Redis delete failed:', error);
    }
  }

  async delPattern(pattern: string): Promise<void> {
    if (!redisClient.isOpen) return;

    try {
      const keys: string[] = [];
      for await (const key of redisClient.scanIterator({ MATCH: pattern, COUNT: 100 })) {
        keys.push(String(key));
      }

      if (keys.length > 0) {
        await redisClient.del(keys);
      }
    } catch (error) {
      logger.error(`Redis pattern delete failed for ${pattern}:`, error);
    }
  }

  async incrementUniqueView(postId: string, userId: string, ttlSeconds = 86400): Promise<boolean> {
    if (!redisClient.isOpen) return true;

    const dedupeKey = cacheKeys.viewDedup(postId, userId);
    const wasSet = await redisClient.set(dedupeKey, '1', { NX: true, EX: ttlSeconds });
    if (!wasSet) return false;

    await redisClient.incr(cacheKeys.viewDelta(postId));
    return true;
  }
}

export const cacheService = new CacheService();
