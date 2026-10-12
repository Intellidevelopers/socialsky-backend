import { Document, Types } from 'mongoose';

export interface IStory extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  type: 'image' | 'video' | 'text';
  mediaType?: 'image' | 'video';
  mediaUrl?: string;
  thumbnailUrl?: string;
  text?: string;
  searchText?: string;
  backgroundGradient?: string[];
  textColor?: string;
  duration: number;
  seenBy: Types.ObjectId[];
  viewsCount: number;
  isDeleted: boolean;
  isArchived: boolean;
  expiresAt: Date;
  hashtags: string[];
  mentions: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IPopulatedStoryUser {
  _id: Types.ObjectId;
  username: string;
  fullName: string;
  profilePhoto: string | null;
}

export interface IStoryGroup {
  userId: string;
  username: string;
  fullName: string;
  profilePhoto: string | null;
  isOnline: boolean;
  hasUnseen: boolean;
  stories: IStory[];
}
