import mongoose, { Schema } from 'mongoose';
import { INotification } from './notifications.interface';

const notificationSchema = new Schema<INotification>(
  {
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sender: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: [
        'follow',
        'like_post',
        'like_comment',
        'like_reply',
        'comment',
        'reply',
        'bookmark',
        'mention',
        'mention_post',
        'mention_reel',
        'mention_story',
        'mention_comment',
        'new_post',
        'new_reel',
        'live_started',
        'profile_view',
        'family_pairing',
      ],
      required: true,
    },
    post: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      default: null,
    },
    comment: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    reply: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    text: {
      type: String,
      default: null,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  { timestamps: true }
);

// Index for fetching notifications for a user sorted by date
notificationSchema.index({ recipient: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipient: 1, sender: 1, type: 1, post: 1, createdAt: -1 });

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);
