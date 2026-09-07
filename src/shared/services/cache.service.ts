import { redisClient } from '../../config/redis';
import { env } from '../../config/env';
import logger from '../logger';

/**
 * CACHE POLICY — explicit per-feature TTLs.
 *
 * Feed / Ranking / Recommendations  → ENABLED  (expensive computation)
 * Post detail                        → ENABLED  (read-heavy, 60s TTL)
 * Hashtag search / trending / feed   → ENABLED  (slow-changing data)
 * Search autocomplete / trending     → ENABLED  (read-heavy, short TTL)
 * View deduplication                 → ENABLED  (correctness requirement)
 * Token blacklist                    → ENABLED  (security requirement)
 * Rate limiting                      → ENABLED  (targeted endpoints only)
 * Livestream real-time state         → ENABLED  (ephemeral coordination)
 * Online presence (chat/story)       → ENABLED  (real-time coordination)
 * Comments, likes, follows           → DISABLED (volatile, cheap DB queries)
 * Auth, settings, notifications      → DISABLED (cheap DB queries)
 */
export const CACHE_TTL = {
  /** Paginated feed pages — 120s staleness is acceptable for social feeds */
  FEED_PAGINATION: env.FEED_CACHE_TTL_SECONDS,
  /** Single post metadata — 60s; comments excluded to avoid stale threads */
  POST_DETAIL: 60,
  /** Hashtag search results — 120s */
  HASHTAG_SEARCH: 120,
  /** Trending hashtags — refreshed by background worker every 15 min */
  HASHTAG_TRENDING: 300,
  /** Hashtag post feed — 120s */
  HASHTAG_FEED: 120,
  /** Autocomplete suggestions — 60s */
  SEARCH_AUTOCOMPLETE: 60,
  /** Trending search results — 300s */
  SEARCH_TRENDING: 300,
  /** View deduplication window — 24h */
  VIEW_DEDUP: 86400,
} as const;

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

// In-flight promise map for cache stampede / single-flight protection
const inFlightRequests = new Map<string, Promise<any>>();

export class CacheService {
  private metrics = {
    hits: 0,
    misses: 0,
    gets: 0,
    sets: 0,
    dels: 0,
    errors: 0,
  };

  getMetrics() {
    return {
      ...this.metrics,
      hitRatio: this.metrics.gets > 0 ? (this.metrics.hits / this.metrics.gets).toFixed(4) : '0.0000',
    };
  }

  /**
   * Fetch with single-flight stampede protection:
   * If multiple concurrent requests ask for the same missing cache key,
   * only ONE execution of generatorFn will run while others wait.
   */
  async getOrSet<T>(key: string, generatorFn: () => Promise<T>, ttlSeconds = env.METADATA_CACHE_TTL_SECONDS): Promise<T> {
    const cached = await this.getJson<T>(key);
    if (cached !== null) {
      return cached;
    }

    // Check if there is already an in-flight computation for this key
    const ongoing = inFlightRequests.get(key);
    if (ongoing) {
      return ongoing as Promise<T>;
    }

    // Execute computation and store promise
    const promise = (async () => {
      try {
        const result = await generatorFn();
        if (result !== undefined && result !== null) {
          await this.setJson(key, result, ttlSeconds);
        }
        return result;
      } finally {
        inFlightRequests.delete(key);
      }
    })();

    inFlightRequests.set(key, promise);
    return promise;
  }

  async getJson<T>(key: string): Promise<T | null> {
    this.metrics.gets++;
    // Try in-memory first
    const inMemory = inMemoryCache.get(key);
    if (inMemory && inMemory.expiresAt > Date.now()) {
      try {
        this.metrics.hits++;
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
          this.metrics.hits++;
          return JSON.parse(value) as T;
        }
      } catch (error) {
        this.metrics.errors++;
        logger.error(`Redis get failed for ${key}:`, error);
      }
    }

    this.metrics.misses++;
    return null;
  }

  async setJson(key: string, value: unknown, ttlSeconds = env.METADATA_CACHE_TTL_SECONDS): Promise<void> {
    this.metrics.sets++;
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const stringValue = JSON.stringify(value);

    // Store in memory
    inMemoryCache.set(key, { value: stringValue, expiresAt });

    // Try to store in Redis
    if (redisClient.isOpen) {
      try {
        await redisClient.setEx(key, ttlSeconds, stringValue);
      } catch (error) {
        this.metrics.errors++;
        logger.error(`Redis set failed for ${key}:`, error);
      }
    }
  }

  async del(keys: string[]): Promise<void> {
    this.metrics.dels++;
    // Delete from in-memory
    keys.forEach(key => inMemoryCache.delete(key));

    // Try to delete from Redis
    if (redisClient.isOpen && keys.length > 0) {
      try {
        await redisClient.del(keys);
      } catch (error) {
        this.metrics.errors++;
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
        const deltaKey = cacheKeys.viewDelta(postId);
        await redisClient.incr(deltaKey);
        await redisClient.expire(deltaKey, ttlSeconds);
      } catch (error) {
        logger.error(`Redis unique view increment failed for post ${postId}:`, error);
      }
    }

    return true;
  }
}

export const cacheService = new CacheService();
