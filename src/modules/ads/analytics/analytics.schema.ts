import mongoose, { Schema } from 'mongoose';
import { IAdDeliveryEvent, IAdAnalyticsDaily } from './analytics.interface';

const adDeliveryEventSchema = new Schema<IAdDeliveryEvent>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'AdCampaign', required: true },
    adGroupId: { type: Schema.Types.ObjectId, ref: 'AdGroup', required: true },
    creativeId: { type: Schema.Types.ObjectId, ref: 'AdCreative', required: true },
    placement: { type: String, enum: ['feed', 'reel'], required: true },
    eventType: {
      type: String,
      enum: ['impression', 'click', 'video_view', 'profile_visit', 'cta_click'],
      required: true,
    },
    viewerUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    sessionId: { type: String, default: null },
    costCharged: { type: Number, required: true },
    currency: { type: String, enum: ['NGN'], default: 'NGN' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const adAnalyticsDailySchema = new Schema<IAdAnalyticsDaily>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'AdCampaign', required: true },
    adGroupId: { type: Schema.Types.ObjectId, ref: 'AdGroup', default: null },
    creativeId: { type: Schema.Types.ObjectId, ref: 'AdCreative', default: null },
    date: { type: String, required: true },
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    videoViews: { type: Number, default: 0 },
    profileVisits: { type: Number, default: 0 },
    ctaClicks: { type: Number, default: 0 },
    spend: { type: Number, default: 0 },
    ctr: { type: Number, default: 0 },
    cpm: { type: Number, default: null },
    cpc: { type: Number, default: null },
    cpv: { type: Number, default: null },
  },
  { timestamps: true }
);

adAnalyticsDailySchema.index({ advertiserId: 1, date: 1 });
adAnalyticsDailySchema.index({ campaignId: 1, date: 1 });
adAnalyticsDailySchema.index({ adGroupId: 1, date: 1 });
adAnalyticsDailySchema.index({ creativeId: 1, date: 1 });

export const AdDeliveryEvent = mongoose.model<IAdDeliveryEvent>(
  'AdDeliveryEvent',
  adDeliveryEventSchema
);

export const AdAnalyticsDaily = mongoose.model<IAdAnalyticsDaily>(
  'AdAnalyticsDaily',
  adAnalyticsDailySchema
);
