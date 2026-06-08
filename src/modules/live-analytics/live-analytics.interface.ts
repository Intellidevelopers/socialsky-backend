import { Document, Types } from 'mongoose';

export interface ILiveAnalytics extends Document {
  stream: Types.ObjectId;
  host: Types.ObjectId;
  viewerCount: number;
  peakViewers: number;
  totalLikes: number;
  totalComments: number;
  totalGifts: number;
  totalCoins: number;
  uniqueViewers: number;
  averageWatchTime: number;
  startedAt?: Date;
  endedAt?: Date;
  duration: number;
  createdAt: Date;
  updatedAt: Date;
}
