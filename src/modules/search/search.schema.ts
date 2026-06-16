import mongoose, { Schema } from 'mongoose';
import { IRecentSearch } from './search.interface';

const recentSearchSchema = new Schema<IRecentSearch>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    query: { type: String, required: true, trim: true },
    targetType: {
      type: String,
      enum: ['query', 'user', 'post', 'reel', 'story', 'hashtag'],
      default: 'query',
    },
    targetId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

recentSearchSchema.index({ userId: 1, updatedAt: -1 });
recentSearchSchema.index({ userId: 1, query: 1, targetType: 1, targetId: 1 }, { unique: true });

export const RecentSearch = mongoose.model<IRecentSearch>('RecentSearch', recentSearchSchema);
