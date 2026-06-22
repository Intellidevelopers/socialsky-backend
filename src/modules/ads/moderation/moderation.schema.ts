import mongoose, { Schema } from 'mongoose';
import { IAdReviewLog } from './moderation.interface';

const adReviewLogSchema = new Schema<IAdReviewLog>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'AdCampaign', default: null },
    adGroupId: { type: Schema.Types.ObjectId, ref: 'AdGroup', default: null },
    creativeId: { type: Schema.Types.ObjectId, ref: 'AdCreative', default: null },
    reviewTargetType: {
      type: String,
      enum: ['advertiser', 'campaign', 'creative'],
      required: true,
    },
    action: {
      type: String,
      enum: ['approved', 'rejected', 'changes_requested', 'suspended'],
      required: true,
    },
    reasonCode: { type: String, default: null },
    note: { type: String, default: null },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reviewedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const AdReviewLog = mongoose.model<IAdReviewLog>('AdReviewLog', adReviewLogSchema);
