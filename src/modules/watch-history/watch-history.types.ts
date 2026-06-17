import { Types } from 'mongoose';

export interface AddToWatchHistoryDTO {
  postId: string;
  progress?: number;
}

export interface WatchHistoryResponseItem {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  watchedAt: Date;
  progress?: number;
  post?: {
    _id: Types.ObjectId;
    mediaThumbnail?: string | null;
    views: number;
    mediaType: string;
  };
}
