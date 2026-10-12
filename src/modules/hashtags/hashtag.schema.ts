import mongoose, { Schema } from 'mongoose';
import { IHashtag, IHashtagFollow } from './hashtag.interface';

const hashtagSchema = new Schema<IHashtag>(
  {
    tag: { type: String, required: true, trim: true, lowercase: true },
    slug: { type: String, required: true, trim: true, lowercase: true },
    postsCount: { type: Number, default: 0 },
    reelsCount: { type: Number, default: 0 },
    storiesCount: { type: Number, default: 0 },
    commentsCount: { type: Number, default: 0 },
    followersCount: { type: Number, default: 0 },
    engagementScore: { type: Number, default: 0 },
    velocityScore: { type: Number, default: 0, index: true },
    weeklyEngagementBaseline: { type: Number, default: 0 },
    lastTrendComputedAt: { type: Date, default: null },
    isTrending: { type: Boolean, default: false },
  },
  { timestamps: true }
);

hashtagSchema.index({ tag: 1 }, { unique: true });
hashtagSchema.index({ slug: 1 }, { unique: true });
hashtagSchema.index({ tag: 1, engagementScore: -1, followersCount: -1 });
hashtagSchema.index({ slug: 1, engagementScore: -1, followersCount: -1 });
hashtagSchema.index({ engagementScore: -1, updatedAt: -1 });
hashtagSchema.index({ isTrending: 1, engagementScore: -1 });

const hashtagFollowSchema = new Schema<IHashtagFollow>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    hashtagId: { type: Schema.Types.ObjectId, ref: 'Hashtag', required: true },
    tag: { type: String, required: true, lowercase: true },
  },
  { timestamps: true }
);

hashtagFollowSchema.index({ userId: 1, hashtagId: 1 }, { unique: true });
hashtagFollowSchema.index({ userId: 1, createdAt: -1 });
hashtagFollowSchema.index({ tag: 1, createdAt: -1 });

export const Hashtag = mongoose.model<IHashtag>('Hashtag', hashtagSchema);
export const HashtagFollow = mongoose.model<IHashtagFollow>('HashtagFollow', hashtagFollowSchema);
