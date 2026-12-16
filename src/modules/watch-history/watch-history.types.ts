import { Types } from 'mongoose';

export interface AddToWatchHistoryDTO {
  eventId?: string;
  postId: string;
  progress?: number;       // Progress fraction (0.0 - 1.0) or seconds
  watchedSeconds?: number; // Actual seconds watched (for totalWatchTimeSeconds accumulation)
  completed?: boolean;     // Whether the viewer watched to completion (for completedViews)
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
