import mongoose, { Schema } from 'mongoose';
import { IFollow } from './follow.interface';

const followSchema = new Schema<IFollow>(
  {
    follower: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    following: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

// Compound index to prevent duplicate follows and optimize lookups
followSchema.index({ follower: 1, following: 1 }, { unique: true });
followSchema.index({ following: 1 });

export const Follow = mongoose.model<IFollow>('Follow', followSchema);
