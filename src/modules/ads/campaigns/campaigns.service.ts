import * as CampaignsRepository from './campaigns.repository';
import * as AdvertiserRepository from '../advertiser/advertiser.repository';
import { Types } from 'mongoose';

export const createCampaign = async (
  userId: string | Types.ObjectId,
  data: {
    name: string;
    objective: 'reach' | 'traffic' | 'video_views' | 'engagement' | 'app_installs';
    budgetType: 'daily' | 'lifetime';
    totalBudget: number;
    dailyBudget?: number;
    startDate: Date;
    endDate?: Date;
  }
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  return CampaignsRepository.createCampaign({
    ...data,
    advertiserId: advertiser._id,
    createdBy: new Types.ObjectId(userId),
  });
};

export const getCampaigns = async (
  userId: string | Types.ObjectId,
  options: { page?: number; limit?: number; status?: string } = {}
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  return CampaignsRepository.findCampaignsByAdvertiserId(advertiser._id, options);
};

export const getCampaign = async (userId: string | Types.ObjectId, campaignId: string) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  if (campaign.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return campaign;
};

export const updateCampaign = async (
  userId: string | Types.ObjectId,
  campaignId: string,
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
  }>
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  if (campaign.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.updateCampaign(campaignId, data);
};

export const pauseCampaign = async (userId: string | Types.ObjectId, campaignId: string) => {
  return updateCampaign(userId, campaignId, { status: 'paused' });
};

export const resumeCampaign = async (userId: string | Types.ObjectId, campaignId: string) => {
  const campaign = await getCampaign(userId, campaignId);
  
  // Check if campaign can be resumed
  if (campaign.reviewStatus !== 'approved') {
    throw new Error('Campaign must be approved before it can be resumed');
  }

  return updateCampaign(userId, campaignId, { status: 'active' });
};

export const submitCampaignForReview = async (
  userId: string | Types.ObjectId,
  campaignId: string
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  if (campaign.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  // Check if advertiser is approved
  if (advertiser.verificationStatus !== 'approved') {
    throw new Error('Advertiser account must be approved first');
  }

  // Check if there's at least one ad group and creative
  const adGroups = await CampaignsRepository.findAdGroupsByCampaignId(campaignId);
  if (adGroups.length === 0) {
    throw new Error('Campaign must have at least one ad group');
  }

  let hasCreative = false;
  for (const adGroup of adGroups) {
    const creatives = await CampaignsRepository.findAdCreativesByAdGroupId(adGroup._id);
    if (creatives.length > 0) {
      hasCreative = true;
      break;
    }
  }

  if (!hasCreative) {
    throw new Error('Campaign must have at least one creative');
  }

  return CampaignsRepository.updateCampaign(campaignId, {
    status: 'pending_review',
    reviewStatus: 'pending',
  });
};

// Ad Group Services
export const createAdGroup = async (
  userId: string | Types.ObjectId,
  campaignId: string,
  data: {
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
  }
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  if (campaign.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.createAdGroup({
    ...data,
    campaignId: new Types.ObjectId(campaignId),
    advertiserId: advertiser._id,
  });
};

export const getAdGroups = async (userId: string | Types.ObjectId, campaignId: string) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  if (campaign.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.findAdGroupsByCampaignId(campaignId);
};

export const updateAdGroup = async (
  userId: string | Types.ObjectId,
  adGroupId: string,
  data: any
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const adGroup = await CampaignsRepository.findAdGroupById(adGroupId);
  if (!adGroup) {
    throw new Error('Ad group not found');
  }

  if (adGroup.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.updateAdGroup(adGroupId, data);
};

// Ad Creative Services
export const createAdCreative = async (
  userId: string | Types.ObjectId,
  adGroupId: string,
  data: {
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
  }
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const adGroup = await CampaignsRepository.findAdGroupById(adGroupId);
  if (!adGroup) {
    throw new Error('Ad group not found');
  }

  if (adGroup.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.createAdCreative({
    ...data,
    advertiserId: advertiser._id,
    campaignId: adGroup.campaignId,
    adGroupId: new Types.ObjectId(adGroupId),
  });
};

export const getAdCreatives = async (userId: string | Types.ObjectId, adGroupId: string) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const adGroup = await CampaignsRepository.findAdGroupById(adGroupId);
  if (!adGroup) {
    throw new Error('Ad group not found');
  }

  if (adGroup.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.findAdCreativesByAdGroupId(adGroupId);
};

export const updateAdCreative = async (
  userId: string | Types.ObjectId,
  creativeId: string,
  data: any
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const creative = await CampaignsRepository.findAdCreativeById(creativeId);
  if (!creative) {
    throw new Error('Creative not found');
  }

  if (creative.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  return CampaignsRepository.updateAdCreative(creativeId, data);
};

export const submitCreativeForReview = async (
  userId: string | Types.ObjectId,
  creativeId: string
) => {
  return updateAdCreative(userId, creativeId, {
    moderationStatus: 'pending_review',
  });
};
