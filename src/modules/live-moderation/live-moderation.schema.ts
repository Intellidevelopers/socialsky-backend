import mongoose, { Schema } from 'mongoose';
import { ILiveModeration } from './live-moderation.interface';

const LiveModerationSchema = new Schema<ILiveModeration>(
  {
    stream: { type: Schema.Types.ObjectId, ref: 'LiveStream', required: true, index: true },
    host: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    targetUser: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    moderator: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    action: {
      type: String,
      enum: ['mute', 'ban', 'kick', 'slow_mode', 'moderator', 'blocked_word'],
      required: true,
      index: true,
    },
    reason: { type: String, default: '' },
    durationSeconds: { type: Number, default: 0 },
    word: { type: String, default: '' },
    expiresAt: { type: Date, default: null },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

LiveModerationSchema.index({ stream: 1, targetUser: 1, action: 1, isActive: 1 });

export const LiveModeration = mongoose.model<ILiveModeration>('LiveModeration', LiveModerationSchema);
export default LiveModeration;
