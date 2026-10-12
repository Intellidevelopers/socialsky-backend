import mongoose, { Schema } from 'mongoose';
import { IShare } from './share.interface';

const ShareSchema = new Schema<IShare>(
  {
    sender: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    chat: {
      type: Schema.Types.ObjectId,
      ref: 'Chat',
    },
    type: {
      type: String,
      enum: ['post', 'reel', 'profile'],
      required: true,
    },
    targetId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    message: {
      type: String,
      trim: true,
    },
    channel: {
      type: String,
      enum: ['chat', 'copy_link', 'external'],
      default: 'chat',
      index: true,
    },
    status: {
      type: String,
      enum: ['intent', 'completed'],
      default: 'completed',
      index: true,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

ShareSchema.index({ sender: 1, type: 1, targetId: 1, status: 1, createdAt: -1 });
ShareSchema.index({ type: 1, targetId: 1, status: 1, createdAt: -1 });

export const Share = mongoose.model<IShare>('Share', ShareSchema);
