import { Request, Response, NextFunction } from 'express';
import { redisClient } from '../../config/redis';
import logger from '../logger';

export const rateLimit = (namespace: string, limit: number, windowSeconds: number) => {
  const memory = new Map<string, { count: number; expiresAt: number }>();

  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = (req as any).user?.id || req.ip || 'anonymous';
    const key = `rl:${namespace}:${userId}`;

    if (redisClient.isOpen) {
      try {
        const count = await redisClient.incr(key);
        if (count === 1) await redisClient.expire(key, windowSeconds);
        if (count > limit) {
          return res.status(429).json({ status: 'error', message: 'Too many requests' });
        }
        return next();
      } catch (error) {
        logger.warn('Redis unavailable, using in-memory rate limiting:', error);
        // Fall back to in-memory
      }
    }

    const now = Date.now();
    const current = memory.get(key);
    if (!current || current.expiresAt <= now) {
      memory.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
      return next();
    }

    current.count += 1;
    if (current.count > limit) {
      return res.status(429).json({ status: 'error', message: 'Too many requests' });
    }
    return next();
  };
};
