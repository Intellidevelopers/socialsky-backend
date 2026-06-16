import { Types } from 'mongoose';
import { MentionSourceType } from './mention.interface';

export interface CreateMentionsInput {
  actorId: Types.ObjectId;
  text: string;
  sourceType: MentionSourceType;
  sourceId: Types.ObjectId;
  postId?: Types.ObjectId | null;
  commentId?: Types.ObjectId | null;
  replyId?: Types.ObjectId | null;
}
