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

interface InMemoryCacheEntry {
  value: string;
  expiresAt: number;
  bytes: number;
}

// Limits count UTF-8 key/value data. V8 object overhead is bounded separately
// by key counts. Namespace IDs never roll back to an older, still cached key.
export const CACHE_LIMITS = {
  bytes: 16 * 1024 * 1024, entries: 4096, keyBytes: 1024, namespaces: 4096,
  flights: 256, namespaceTTL: 60 * 60 * 1000, flightTTL: 30_000,
};

export class CacheService {
  private readonly entries = new Map<string, InMemoryCacheEntry>();
  private readonly namespaces = new Map<string, { version: number; expiresAt: number }>();
  private readonly flights = new Map<string, { request: Promise<unknown>; expiresAt: number }>();
  private sequence = 0;
  private bytes = 0;

  constructor(private readonly limits = CACHE_LIMITS, private readonly clock = Date.now) {}

  private remove(key: string) {
    const old = this.entries.get(key);
    if (old) {
      this.bytes -= old.bytes;
      this.entries.delete(key);
    }
  }

  sweep() {
    const now = this.clock();
    for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.remove(key);
    for (const [key, entry] of this.namespaces) if (entry.expiresAt <= now) this.namespaces.delete(key);
    for (const [key, entry] of this.flights) if (entry.expiresAt <= now) this.flights.delete(key);
  }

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
    evictions: 0,
    coalesced: 0,
    rejected: 0,
  };

  getMetrics() {
    return {
      ...this.metrics,
      entries: this.entries.size, bytes: this.bytes, namespaces: this.namespaces.size, flights: this.flights.size,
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

    const ongoing = this.flights.get(key);
    if (ongoing && ongoing.expiresAt > this.clock()) {
      this.metrics.coalesced++;
      return ongoing.request as Promise<T>;
    }
    if (ongoing) this.flights.delete(key);
    if (this.flights.size >= this.limits.flights || Buffer.byteLength(key) > this.limits.keyBytes) {
      return generatorFn();
    }

    const request: Promise<T> = Promise.resolve().then(generatorFn).then(async result => {
      if (result != null && ttlSeconds > 0 && this.flights.get(key)?.request === request) {
        await this.setJson(key, result, ttlSeconds);
      }
      return result;
    }).finally(() => {
      if (this.flights.get(key)?.request === request) this.flights.delete(key);
    });
    this.flights.set(key, { request, expiresAt: this.clock() + this.limits.flightTTL });
    return request;
  }

  async getJson<T>(key: string): Promise<T | null> {
    this.metrics.gets++;
    // Try in-memory first
    const inMemory = this.entries.get(key);
    if (inMemory && inMemory.expiresAt > this.clock()) {
      try {
        this.entries.delete(key);
        this.entries.set(key, inMemory);
        this.metrics.hits++;
        return JSON.parse(inMemory.value) as T;
      } catch {
        this.remove(key);
      }
    } else if (inMemory) {
      this.remove(key);
    }

    this.metrics.misses++;
    return null;
  }

  async setJson(key: string, value: unknown, ttlSeconds = env.METADATA_CACHE_TTL_SECONDS): Promise<void> {
    this.metrics.sets++;
    this.remove(key);
    const keyBytes = Buffer.byteLength(key);
    if (!(ttlSeconds > 0) || !Number.isFinite(ttlSeconds) || keyBytes > this.limits.keyBytes) {
      this.metrics.rejected++;
      return;
    }
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return;
    const bytes = keyBytes + Buffer.byteLength(serialized);
    if (bytes > this.limits.bytes) {
      this.metrics.rejected++;
      return;
    }
    while (this.entries.size >= this.limits.entries || this.bytes + bytes > this.limits.bytes) {
      const oldest = this.entries.keys().next();
      if (oldest.done) return;
      this.remove(oldest.value);
      this.metrics.evictions++;
    }
    this.entries.set(key, { value: serialized, bytes, expiresAt: this.clock() + ttlSeconds * 1000 });
    this.bytes += bytes;
  }

  async del(keys: string[]): Promise<void> {
    this.metrics.dels++;
    // Delete from in-memory
    keys.forEach(key => this.remove(key));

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
    const inMemoryKeys = [...this.entries.keys()];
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
      this.remove(key);
      deleted++;
    }

    return { deleted, skipped: false, matched: Math.max(matched, deleted) };
  }

  private version(namespace: string, scope: string, bump: boolean) {
    const key = hashScope(JSON.stringify([namespace, scope]));
    const existing = this.namespaces.get(key);
    const now = this.clock();
    if (!bump && existing && existing.expiresAt > now) return String(existing.version);
    this.namespaces.delete(key);
    if (this.namespaces.size >= this.limits.namespaces) {
      const oldest = this.namespaces.keys().next();
      if (!oldest.done) this.namespaces.delete(oldest.value);
    }
    const version = ++this.sequence;
    this.namespaces.set(key, { version, expiresAt: now + this.limits.namespaceTTL });
    return String(version);
  }

  async getNamespaceVersion(namespace: string, scope: string): Promise<string> {
    this.metrics.namespaceVersionGets++;
    return this.version(namespace, scope, false);
  }

  async bumpNamespaceVersion(namespace: string, scope: string): Promise<string> {
    this.metrics.namespaceVersionBumps++;
    return this.version(namespace, scope, true);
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
setInterval(() => cacheService.sweep(), 15_000).unref();
