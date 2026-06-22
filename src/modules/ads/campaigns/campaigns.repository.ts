import { AdCampaign, AdGroup, AdCreative } from './campaigns.schema';
import { Types } from 'mongoose';

export { AdCampaign, AdGroup, AdCreative };

// Campaign Repository
export const createCampaign = async (data: {
  advertiserId: Types.ObjectId;
  name: string;
  objective: 'reach' | 'traffic' | 'video_views' | 'engagement' | 'app_installs';
  budgetType: 'daily' | 'lifetime';
  totalBudget: number;
  dailyBudget?: number;
  startDate: Date;
  endDate?: Date;
  createdBy: Types.ObjectId;
}) => {
  const campaign = new AdCampaign(data);
  return campaign.save();
};

export const findCampaignById = async (id: string | Types.ObjectId) => {
  return AdCampaign.findById(id);
};

export const findCampaignsByAdvertiserId = async (
  advertiserId: string | Types.ObjectId,
  options: { page?: number; limit?: number; status?: string } = {}
) => {
  const page = options.page || 1;
  const limit = options.limit || 20;
  const skip = (page - 1) * limit;
  const filter: any = { advertiserId };
  if (options.status) filter.status = options.status;

  const [campaigns, total] = await Promise.all([
    AdCampaign.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AdCampaign.countDocuments(filter),
  ]);

  return {
    campaigns,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const updateCampaign = async (
  id: string | Types.ObjectId,
  data: Partial<{
    name: string;
    objective: 'reach' | 'traffic' | 'video_views' | 'engagement' | 'app_installs';
    budgetType: 'daily' | 'lifetime';
    totalBudget: number;
    dailyBudget?: number;
    startDate: Date;
    endDate?: Date;
    status:
      | 'draft'
      | 'pending_review'
      | 'approved'
      | 'active'
      | 'paused'
      | 'rejected'
      | 'completed'
      | 'out_of_budget'
      | 'ended';
    reviewStatus: 'not_submitted' | 'pending' | 'approved' | 'rejected' | 'changes_requested';
    reviewNotes?: string;
    spentAmount?: number;
  }>
) => {
  return AdCampaign.findByIdAndUpdate(id, data, { returnDocument: 'after' });
};

// Ad Group Repository
export const createAdGroup = async (data: {
  campaignId: Types.ObjectId;
  advertiserId: Types.ObjectId;
  name: string;
  placements: ('feed' | 'reel')[];
  targeting: any;
  budgetType: 'daily' | 'lifetime';
  dailyBudget?: number;
  lifetimeBudget?: number;
  bidStrategy?: 'auto_cpm' | 'auto_cpc' | 'auto_cpv';
  billingEvent?: 'impression' | 'click' | 'video_view';
  pacing?: 'standard' | 'accelerated';
  startDate: Date;
  endDate?: Date;
}) => {
  const adGroup = new AdGroup(data);
  return adGroup.save();
};

export const findAdGroupById = async (id: string | Types.ObjectId) => {
  return AdGroup.findById(id);
};

export const findAdGroupsByCampaignId = async (campaignId: string | Types.ObjectId) => {
  return AdGroup.find({ campaignId }).sort({ createdAt: -1 });
};

export const updateAdGroup = async (
  id: string | Types.ObjectId,
  data: Partial<{
    name: string;
    placements: ('feed' | 'reel')[];
    status: 'draft' | 'active' | 'paused' | 'archived';
    targeting: any;
    budgetType: 'daily' | 'lifetime';
    dailyBudget?: number;
    lifetimeBudget?: number;
    bidStrategy: 'auto_cpm' | 'auto_cpc' | 'auto_cpv';
    billingEvent: 'impression' | 'click' | 'video_view';
    pacing: 'standard' | 'accelerated';
    startDate: Date;
    endDate?: Date;
    spentAmount?: number;
  }>
) => {
  return AdGroup.findByIdAndUpdate(id, data, { returnDocument: 'after' });
};

// Ad Creative Repository
export const createAdCreative = async (data: {
  advertiserId: Types.ObjectId;
  campaignId: Types.ObjectId;
  adGroupId: Types.ObjectId;
  creativeType: 'image' | 'video';
  placementType: 'feed' | 'reel';
  mediaUrl: string;
  thumbnailUrl?: string;
  caption?: string;
  headline?: string;
  ctaLabel?:
    | 'Shop Now'
    | 'Learn More'
    | 'Visit Website'
    | 'Install App'
    | 'Sign Up'
    | 'Message Business';
  destinationUrl?: string;
  deepLink?: string;
  durationSec?: number;
  aspectRatio?: '1:1' | '4:5' | '9:16' | '16:9';
}) => {
  const creative = new AdCreative(data);
  return creative.save();
};

export const findAdCreativeById = async (id: string | Types.ObjectId) => {
  return AdCreative.findById(id);
};

export const findAdCreativesByAdGroupId = async (adGroupId: string | Types.ObjectId) => {
  return AdCreative.find({ adGroupId }).sort({ createdAt: -1 });
};

export const updateAdCreative = async (
  id: string | Types.ObjectId,
  data: Partial<{
    creativeType: 'image' | 'video';
    placementType: 'feed' | 'reel';
    mediaUrl: string;
    thumbnailUrl?: string;
    caption?: string;
    headline?: string;
    ctaLabel?:
      | 'Shop Now'
      | 'Learn More'
      | 'Visit Website'
      | 'Install App'
      | 'Sign Up'
      | 'Message Business';
    destinationUrl?: string;
    deepLink?: string;
    durationSec?: number;
    aspectRatio?: '1:1' | '4:5' | '9:16' | '16:9';
    moderationStatus: 'pending_review' | 'approved' | 'rejected' | 'changes_requested';
    moderationNotes?: string;
    status: 'draft' | 'ready' | 'active' | 'paused' | 'archived';
  }>
) => {
  return AdCreative.findByIdAndUpdate(id, data, { returnDocument: 'after' });
};

export const findPendingCampaigns = async () => {
  return AdCampaign.find({ reviewStatus: 'pending' });
};

export const findPendingCreatives = async () => {
  return AdCreative.find({ moderationStatus: 'pending_review' });
};
