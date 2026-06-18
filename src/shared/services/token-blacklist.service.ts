import { redisClient } from '../../config/redis';
import logger from '../logger';

interface BlacklistEntry {
  expiresAt: number;
}

const inMemoryBlacklist = new Map<string, BlacklistEntry>();

export class TokenBlacklistService {
  static async add(token: string, ttlSeconds: number): Promise<void> {
    const key = `blacklist:${token}`;
    const expiresAt = Date.now() + ttlSeconds * 1000;

    // Store in in-memory
    inMemoryBlacklist.set(key, { expiresAt });

    // Try Redis
    if (redisClient.isOpen) {
      try {
        await redisClient.set(key, 'true', { EX: ttlSeconds });
      } catch (error) {
        logger.warn('Redis unavailable, token blacklist stored in-memory only:', error);
      }
    }
  }

  static async has(token: string): Promise<boolean> {
    const key = `blacklist:${token}`;
    const now = Date.now();

    // Check in-memory first
    const inMemory = inMemoryBlacklist.get(key);
    if (inMemory) {
      if (inMemory.expiresAt > now) {
        return true;
      }
      // Clean up expired entry
      inMemoryBlacklist.delete(key);
    }

    // Check Redis
    if (redisClient.isOpen) {
      try {
        const result = await redisClient.get(key);
        return !!result;
      } catch (error) {
        logger.warn('Redis unavailable, skipping Redis token blacklist check:', error);
      }
    }

    return false;
  }
}