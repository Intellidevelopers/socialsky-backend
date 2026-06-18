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

// In-memory cache fallback
interface InMemoryCacheEntry {
  value: string;
  expiresAt: number;
}
const inMemoryCache = new Map<string, InMemoryCacheEntry>();
const inMemoryViewDedup = new Map<string, number>();

export class CacheService {
  async getJson<T>(key: string): Promise<T | null> {
    // Try in-memory first
    const inMemory = inMemoryCache.get(key);
    if (inMemory && inMemory.expiresAt > Date.now()) {
      try {
        return JSON.parse(inMemory.value) as T;
      } catch {
        inMemoryCache.delete(key);
      }
    } else if (inMemory) {
      inMemoryCache.delete(key);
    }

    // Try Redis
    if (redisClient.isOpen) {
      try {
        const value = await redisClient.get(key);
        if (value) {
          return JSON.parse(value) as T;
        }
      } catch (error) {
        logger.error(`Redis get failed for ${key}:`, error);
      }
    }

    return null;
  }

  async setJson(key: string, value: unknown, ttlSeconds = env.METADATA_CACHE_TTL_SECONDS): Promise<void> {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const stringValue = JSON.stringify(value);

    // Store in memory
    inMemoryCache.set(key, { value: stringValue, expiresAt });

    // Try to store in Redis
    if (redisClient.isOpen) {
      try {
        await redisClient.setEx(key, ttlSeconds, stringValue);
      } catch (error) {
        logger.error(`Redis set failed for ${key}:`, error);
      }
    }
  }

  async del(keys: string[]): Promise<void> {
    // Delete from in-memory
    keys.forEach(key => inMemoryCache.delete(key));

    // Try to delete from Redis
    if (redisClient.isOpen && keys.length > 0) {
      try {
        await redisClient.del(keys);
      } catch (error) {
        logger.error('Redis delete failed:', error);
      }
    }
  }

  async delPattern(pattern: string): Promise<void> {
    // Delete from in-memory using pattern
    const inMemoryKeys = [...inMemoryCache.keys()];
    inMemoryKeys.forEach(key => {
      // Simple pattern matching: replace * with .* for regex
      const regexPattern = new RegExp(pattern.replace(/\*/g, '.*'));
      if (regexPattern.test(key)) {
        inMemoryCache.delete(key);
      }
    });

    // Try to delete from Redis
    if (redisClient.isOpen) {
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
  }

  async incrementUniqueView(postId: string, userId: string, ttlSeconds = 86400): Promise<boolean> {
    const dedupeKey = cacheKeys.viewDedup(postId, userId);
    const now = Date.now();
    const ttlMs = ttlSeconds * 1000;

    // Check in-memory first
    const lastViewTime = inMemoryViewDedup.get(dedupeKey);
    if (lastViewTime && lastViewTime + ttlMs > now) {
      return false;
    }

    // Update in-memory
    inMemoryViewDedup.set(dedupeKey, now);

    // Try Redis
    if (redisClient.isOpen) {
      try {
        const wasSet = await redisClient.set(dedupeKey, '1', { NX: true, EX: ttlSeconds });
        if (!wasSet) {
          return false;
        }
        await redisClient.incr(cacheKeys.viewDelta(postId));
      } catch (error) {
        logger.error(`Redis unique view increment failed for post ${postId}:`, error);
      }
    }

    return true;
  }
}

export const cacheService = new CacheService();
