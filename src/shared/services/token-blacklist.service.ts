import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';

type TokenBlacklistRecord = {
  tokenHash: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const TokenBlacklistSchema = new Schema<TokenBlacklistRecord>(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

TokenBlacklistSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const TokenBlacklist = mongoose.models.TokenBlacklist
  || mongoose.model<TokenBlacklistRecord>('TokenBlacklist', TokenBlacklistSchema);

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export class TokenBlacklistService {
  static async add(token: string, ttlSeconds: number): Promise<void> {
    await TokenBlacklist.updateOne(
      { tokenHash: hashToken(token) },
      {
        $set: {
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + ttlSeconds * 1000),
        },
      },
      { upsert: true }
    );
  }

  static async revokedHashes(hashes: string[]): Promise<Set<string>> {
    const rows = await TokenBlacklist.distinct('tokenHash', {
      tokenHash: { $in: hashes }, expiresAt: { $gt: new Date() },
    });
    return new Set(rows);
  }

  static async has(token: string): Promise<boolean> {
    const record = await TokenBlacklist.findOne({
      tokenHash: hashToken(token),
      expiresAt: { $gt: new Date() },
    }).select('_id').lean();
    return Boolean(record);
  }
}
