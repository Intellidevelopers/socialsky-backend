import crypto from 'crypto';
import mongoose, { Schema, Types } from 'mongoose';
import { env } from '../../config/env';
import logger from '../logger';

/**
 * Local process cache policy.
 *
 * Cache entries are an optimization only. Correctness paths such as OTPs,
 * token revocation, rate limits, job state, and view dedupe are persisted
 * in MongoDB so the backend does not depend on an external cache service.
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
  VIEW_DEDUP: 24 * 60 * 60,
} as const;

export const cacheKeys = {
  feed: (userId: string, cursor: string | null, limit: number, reelsOnly: boolean, type = 'personal') =>
    `feed:v2:${type}:${userId}:${cursor || 'start'}:${limit}:${reelsOnly ? 'reels' : 'posts'}`,
  globalFeed: (type: 'trending' | 'recommended' | 'new', userId: string, cursor: string | null, limit: number) =>
    `feed:v2:global:${type}:${userId}:${cursor || 'start'}:${limit}`,
  feedSession: (feedType: string, userId: string, sessionId: string) =>
    `feed:session:v1:${feedType}:${userId}:${sessionId}`,
  post: (postId: string) => `video:${postId}`,
  stats: (postId: string) => `stats:${postId}`,
};

type ViewDedupeRecord = {
  post: Types.ObjectId;
  user: Types.ObjectId;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const ViewDedupeSchema = new Schema<ViewDedupeRecord>(
  {
    post: { type: Schema.Types.ObjectId, ref: 'Post', required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

ViewDedupeSchema.index({ post: 1, user: 1 }, { unique: true });
ViewDedupeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const ViewDedupe = mongoose.models.ViewDedupe || mongoose.model<ViewDedupeRecord>('ViewDedupe', ViewDedupeSchema);

const isDuplicateKeyError = (error: unknown) => (
  typeof error === 'object'
  && error !== null
  && 'code' in error
  && Number((error as { code?: unknown }).code) === 11000
);

const hashScope = (scope: string) => crypto.createHash('sha256').update(scope).digest('hex').slice(0, 16);

// In-memory cache fallback
interface InMemoryCacheEntry {
  value: string;
  expiresAt: number;
}
const inMemoryCache = new Map<string, InMemoryCacheEntry>();
const inMemoryNamespaceVersions = new Map<string, number>();

// In-flight promise map for cache stampede / single-flight protection
const inFlightRequests = new Map<string, Promise<any>>();

export class CacheService {
  private metrics = {
    hits: 0,
    misses: 0,
    gets: 0,
    sets: 0,
    dels: 0,
    patternDels: 0,
    patternDelSkips: 0,
    namespaceVersionGets: 0,
    namespaceVersionBumps: 0,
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

    this.metrics.misses++;
    return null;
  }

  async setJson(key: string, value: unknown, ttlSeconds = env.METADATA_CACHE_TTL_SECONDS): Promise<void> {
    this.metrics.sets++;
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const stringValue = JSON.stringify(value);

    // Store in memory
    inMemoryCache.set(key, { value: stringValue, expiresAt });

  }

  async del(keys: string[]): Promise<void> {
    this.metrics.dels++;
    // Delete from in-memory
    keys.forEach(key => inMemoryCache.delete(key));

  }

  async delPattern(
    pattern: string,
    options: { reason: string; maxKeys?: number }
  ): Promise<{ deleted: number; skipped: boolean; matched: number }> {
    this.metrics.patternDels++;
    const maxKeys = options.maxKeys ?? 1000;
    let matched = 0;
    let deleted = 0;

    // Delete from in-memory using pattern
    const inMemoryKeys = [...inMemoryCache.keys()];
    const regexPattern = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    for (const key of inMemoryKeys) {
      if (!regexPattern.test(key)) continue;
      matched++;
      if (matched > maxKeys) {
        this.metrics.patternDelSkips++;
        logger.warn('Cache pattern delete skipped because it exceeded maxKeys', {
          pattern,
          reason: options.reason,
          maxKeys,
        });
        return { deleted, skipped: true, matched };
      }
      inMemoryCache.delete(key);
      deleted++;
    }

    return { deleted, skipped: false, matched: Math.max(matched, deleted) };
  }

  async getNamespaceVersion(namespace: string, scope: string): Promise<string> {
    this.metrics.namespaceVersionGets++;
    const key = `${namespace}:${hashScope(scope)}`;
    return String(inMemoryNamespaceVersions.get(key) || 0);
  }

  async bumpNamespaceVersion(namespace: string, scope: string): Promise<string> {
    this.metrics.namespaceVersionBumps++;
    const key = `${namespace}:${hashScope(scope)}`;

    const nextInMemoryVersion = (inMemoryNamespaceVersions.get(key) || 0) + 1;
    inMemoryNamespaceVersions.set(key, nextInMemoryVersion);
    return String(nextInMemoryVersion);
  }

  async incrementUniqueView(postId: string, userId: string, ttlSeconds = CACHE_TTL.VIEW_DEDUP): Promise<boolean> {
    try {
      await ViewDedupe.create({
        post: new Types.ObjectId(postId),
        user: new Types.ObjectId(userId),
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      });
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      this.metrics.errors++;
      throw error;
    }
  }
}

export const cacheService = new CacheService();
