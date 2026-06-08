import { Document, Types } from 'mongoose';

export type LiveModerationAction = 'mute' | 'ban' | 'kick' | 'slow_mode' | 'moderator' | 'blocked_word';

export interface ILiveModeration extends Document {
  stream: Types.ObjectId;
  host: Types.ObjectId;
  targetUser?: Types.ObjectId | null;
  moderator: Types.ObjectId;
  action: LiveModerationAction;
  reason?: string;
  durationSeconds?: number;
  word?: string;
  expiresAt?: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
