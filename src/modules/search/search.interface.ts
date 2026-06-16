import { Document, Types } from 'mongoose';

export type SearchTargetType = 'query' | 'user' | 'post' | 'reel' | 'story' | 'hashtag';

export interface IRecentSearch extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  query: string;
  targetType: SearchTargetType;
  targetId?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}
