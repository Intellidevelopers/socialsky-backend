import mongoose, { Schema } from 'mongoose';
import { IMention } from './mention.interface';

const mentionSchema = new Schema<IMention>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    mentionedUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sourceType: {
      type: String,
      enum: ['post', 'reel', 'story', 'comment', 'reply'],
      required: true,
    },
    sourceId: { type: Schema.Types.ObjectId, required: true },
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    commentId: { type: Schema.Types.ObjectId, default: null },
    replyId: { type: Schema.Types.ObjectId, default: null },
    text: { type: String, default: '' },
  },
  { timestamps: true }
);

mentionSchema.index({ userId: 1, createdAt: -1 });
mentionSchema.index({ mentionedUserId: 1, createdAt: -1 });
mentionSchema.index({ sourceId: 1, sourceType: 1 });
mentionSchema.index(
  { mentionedUserId: 1, sourceType: 1, sourceId: 1, commentId: 1, replyId: 1 },
  { unique: true }
);

export const Mention = mongoose.model<IMention>('Mention', mentionSchema);
