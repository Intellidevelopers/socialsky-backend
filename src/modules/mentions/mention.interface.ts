import { Document, Types } from 'mongoose';

export type MentionSourceType = 'post' | 'reel' | 'story' | 'comment' | 'reply';

export interface IMention extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  mentionedUserId: Types.ObjectId;
  sourceType: MentionSourceType;
  sourceId: Types.ObjectId;
  postId?: Types.ObjectId | null;
  commentId?: Types.ObjectId | null;
  replyId?: Types.ObjectId | null;
  text?: string;
  createdAt: Date;
  updatedAt: Date;
}
