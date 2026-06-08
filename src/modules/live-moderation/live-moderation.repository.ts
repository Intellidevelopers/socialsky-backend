import { Types } from 'mongoose';
import { LiveModerationAction } from './live-moderation.interface';
import { LiveModeration } from './live-moderation.schema';

export class LiveModerationRepository {
  async create(data: {
    stream: Types.ObjectId;
    host: Types.ObjectId;
    moderator: Types.ObjectId;
    targetUser?: Types.ObjectId;
    action: LiveModerationAction;
    reason?: string;
    durationSeconds?: number;
    word?: string;
  }) {
    const expiresAt = data.durationSeconds ? new Date(Date.now() + data.durationSeconds * 1000) : null;
    return LiveModeration.create({ ...data, expiresAt });
  }

  async isRestricted(stream: Types.ObjectId, user: Types.ObjectId, action: LiveModerationAction) {
    const now = new Date();
    return !!(await LiveModeration.findOne({
      stream,
      targetUser: user,
      action,
      isActive: true,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).exec());
  }

  async getBlockedWords(stream: Types.ObjectId): Promise<string[]> {
    const rows = await LiveModeration.find({ stream, action: 'blocked_word', isActive: true }).select('word').exec();
    return rows.map((row) => row.word || '').filter(Boolean);
  }
}

export const liveModerationRepository = new LiveModerationRepository();
