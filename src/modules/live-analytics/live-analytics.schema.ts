import mongoose, { Schema } from 'mongoose';
import { ILiveAnalytics } from './live-analytics.interface';

const LiveAnalyticsSchema = new Schema<ILiveAnalytics>(
  {
    stream: { type: Schema.Types.ObjectId, ref: 'LiveStream', required: true, unique: true, index: true },
    host: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    viewerCount: { type: Number, default: 0 },
    peakViewers: { type: Number, default: 0 },
    totalLikes: { type: Number, default: 0 },
    totalComments: { type: Number, default: 0 },
    totalGifts: { type: Number, default: 0 },
    totalCoins: { type: Number, default: 0 },
    uniqueViewers: { type: Number, default: 0 },
    averageWatchTime: { type: Number, default: 0 },
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    duration: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const LiveAnalytics = mongoose.model<ILiveAnalytics>('LiveAnalytics', LiveAnalyticsSchema);
export default LiveAnalytics;
