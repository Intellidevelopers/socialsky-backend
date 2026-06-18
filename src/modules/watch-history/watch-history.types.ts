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
    user: any;
    mediaThumbnail?: string | null;
    thumbnails?: any;
    media?: any[];
    mediaUrl?: string | null;
    views: number;
    mediaType: string;
    thumbnail?: string | null;
  };
}
