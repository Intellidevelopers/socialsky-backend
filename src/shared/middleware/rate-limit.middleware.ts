import { Request, Response, NextFunction } from 'express';
import mongoose, { Schema } from 'mongoose';
import { RateLimitError } from '../errors/app-error';

type RateLimitRecord = {
  key: string;
  count: number;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const RateLimitSchema = new Schema<RateLimitRecord>(
  {
    key: { type: String, required: true, unique: true, index: true },
    count: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

RateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RateLimit = mongoose.models.RateLimit || mongoose.model<RateLimitRecord>('RateLimit', RateLimitSchema);

export const rateLimit = (namespace: string, limit: number, windowSeconds: number) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = (req as any).user?.id || req.ip || 'anonymous';
    const key = `rl:${namespace}:${userId}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + windowSeconds * 1000);

    const increment = () => RateLimit.findOneAndUpdate(
      { key, expiresAt: { $gt: now } }, { $inc: { count: 1 } }, { returnDocument: 'after' }
    ).lean();
    let record = await increment();
    if (!record) {
      // Only a missing or expired window may be reset. A concurrent winner
      // owns the unique key, so charge its active window on a duplicate.
      try {
        record = await RateLimit.findOneAndUpdate(
          { key, expiresAt: { $lte: now } }, { $set: { count: 1, expiresAt } },
          { upsert: true, returnDocument: 'after' }
        ).lean();
      } catch (error: any) {
        if (error.code !== 11000) throw error;
        record = await increment();
      }
    }
    if (!record || record.count > limit) return next(new RateLimitError());
    return next();
  };
};
