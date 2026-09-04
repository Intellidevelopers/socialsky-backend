import { Document, Types } from 'mongoose';

export interface IHashtag extends Document {
  _id: Types.ObjectId;
  tag: string;
  slug: string;
  postsCount: number;
  reelsCount: number;
  storiesCount: number;
  commentsCount: number;
  followersCount: number;
  engagementScore: number;
  velocityScore: number;
  weeklyEngagementBaseline: number;
  lastTrendComputedAt: Date | null;
  isTrending: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IHashtagFollow extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  hashtagId: Types.ObjectId;
  tag: string;
  createdAt: Date;
  updatedAt: Date;
}
