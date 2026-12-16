import mongoose, { Schema } from 'mongoose';
import { IAdCampaign, IAdGroup, IAdCreative } from './campaigns.interface';

const adCampaignSchema = new Schema<IAdCampaign>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    name: { type: String, required: true },
    objective: {
      type: String,
      enum: ['reach', 'traffic', 'video_views', 'engagement', 'app_installs'],
      required: true,
    },
    budgetType: { type: String, enum: ['daily', 'lifetime'], required: true },
    totalBudget: { type: Number, required: true },
    dailyBudget: { type: Number, default: null },
    spentAmount: { type: Number, default: 0 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
    status: {
      type: String,
      enum: [
        'draft',
        'pending_review',
        'approved',
        'active',
        'paused',
        'rejected',
        'completed',
        'out_of_budget',
        'ended',
      ],
      default: 'draft',
    },
    reviewStatus: {
      type: String,
      enum: ['not_submitted', 'pending', 'approved', 'rejected', 'changes_requested'],
      default: 'not_submitted',
    },
    reviewNotes: { type: String, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

const adGroupSchema = new Schema<IAdGroup>(
  {
    campaignId: { type: Schema.Types.ObjectId, ref: 'AdCampaign', required: true },
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    name: { type: String, required: true },
    placements: {
      type: [String],
      enum: ['feed', 'reel'],
      required: true,
    },
    status: {
      type: String,
      enum: ['draft', 'active', 'paused', 'archived'],
      default: 'draft',
    },
    targeting: {
      countries: { type: [String], default: [] },
      states: { type: [String], default: [] },
      cities: { type: [String], default: [] },
      ageMin: { type: Number, default: null },
      ageMax: { type: Number, default: null },
      genders: {
        type: [String],
        enum: ['male', 'female', 'all'],
        default: [],
      },
      interests: { type: [String], default: [] },
      languages: { type: [String], default: [] },
    },
    budgetType: { type: String, enum: ['daily', 'lifetime'], required: true },
    dailyBudget: { type: Number, default: null },
    lifetimeBudget: { type: Number, default: null },
    bidStrategy: {
      type: String,
      enum: ['auto_cpm', 'auto_cpc', 'auto_cpv'],
      default: 'auto_cpm',
    },
    billingEvent: {
      type: String,
      enum: ['impression', 'click', 'video_view'],
      default: 'impression',
    },
    pacing: { type: String, enum: ['standard', 'accelerated'], default: 'standard' },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
    spentAmount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const adCreativeSchema = new Schema<IAdCreative>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'AdCampaign', required: true },
    adGroupId: { type: Schema.Types.ObjectId, ref: 'AdGroup', required: true },
    creativeType: { type: String, enum: ['image', 'video'], required: true },
    placementType: { type: String, enum: ['feed', 'reel'], required: true },
    mediaUrl: { type: String, required: true },
    thumbnailUrl: { type: String, default: null },
    caption: { type: String, default: null },
    headline: { type: String, default: null },
    ctaLabel: {
      type: String,
      enum: [
        'Shop Now',
        'Learn More',
        'Visit Website',
        'Install App',
        'Sign Up',
        'Message Business',
      ],
      default: 'Learn More',
    },
    destinationUrl: { type: String, default: null },
    deepLink: { type: String, default: null },
    durationSec: { type: Number, default: null },
    aspectRatio: {
      type: String,
      enum: ['1:1', '4:5', '9:16', '16:9'],
      default: null,
    },
    moderationStatus: {
      type: String,
      enum: ['pending_review', 'approved', 'rejected', 'changes_requested'],
      default: 'pending_review',
    },
    moderationNotes: { type: String, default: null },
    status: {
      type: String,
      enum: ['draft', 'ready', 'active', 'paused', 'archived'],
      default: 'draft',
    },
  },
  { timestamps: true }
);

adCampaignSchema.index({ advertiserId: 1, _id: -1 });

export const AdCampaign = mongoose.model<IAdCampaign>('AdCampaign', adCampaignSchema);
export const AdGroup = mongoose.model<IAdGroup>('AdGroup', adGroupSchema);
export const AdCreative = mongoose.model<IAdCreative>('AdCreative', adCreativeSchema);
