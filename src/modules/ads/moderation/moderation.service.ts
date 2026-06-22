import * as ModerationRepository from './moderation.repository';
import * as AdvertiserRepository from '../advertiser/advertiser.repository';
import * as CampaignsRepository from '../campaigns/campaigns.repository';
import { Types } from 'mongoose';

// Admin: Advertiser Moderation
export const getPendingAdvertisers = async () => {
  return AdvertiserRepository.findPendingAdvertisers();
};

export const approveAdvertiser = async (
  adminUserId: string | Types.ObjectId,
  advertiserId: string
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserById(advertiserId);
  if (!advertiser) {
    throw new Error('Advertiser not found');
  }

  const updatedAdvertiser = await AdvertiserRepository.updateAdvertiser(advertiserId, {
    verificationStatus: 'approved',
    status: 'active',
  });

  await ModerationRepository.createReviewLog({
    advertiserId: advertiser._id,
    reviewTargetType: 'advertiser',
    action: 'approved',
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedAdvertiser;
};

export const rejectAdvertiser = async (
  adminUserId: string | Types.ObjectId,
  advertiserId: string,
  reason?: string
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserById(advertiserId);
  if (!advertiser) {
    throw new Error('Advertiser not found');
  }

  const updatedAdvertiser = await AdvertiserRepository.updateAdvertiser(advertiserId, {
    verificationStatus: 'rejected',
    status: 'suspended',
    verificationNotes: reason,
  });

  await ModerationRepository.createReviewLog({
    advertiserId: advertiser._id,
    reviewTargetType: 'advertiser',
    action: 'rejected',
    note: reason,
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedAdvertiser;
};

// Admin: Campaign Moderation
export const getPendingCampaigns = async () => {
  return CampaignsRepository.findPendingCampaigns();
};

export const approveCampaign = async (
  adminUserId: string | Types.ObjectId,
  campaignId: string
) => {
  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  const updatedCampaign = await CampaignsRepository.updateCampaign(campaignId, {
    reviewStatus: 'approved',
    status: 'active',
  });

  await ModerationRepository.createReviewLog({
    advertiserId: campaign.advertiserId,
    campaignId: campaign._id,
    reviewTargetType: 'campaign',
    action: 'approved',
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedCampaign;
};

export const rejectCampaign = async (
  adminUserId: string | Types.ObjectId,
  campaignId: string,
  reason?: string
) => {
  const campaign = await CampaignsRepository.findCampaignById(campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  const updatedCampaign = await CampaignsRepository.updateCampaign(campaignId, {
    reviewStatus: 'rejected',
    status: 'rejected',
    reviewNotes: reason,
  });

  await ModerationRepository.createReviewLog({
    advertiserId: campaign.advertiserId,
    campaignId: campaign._id,
    reviewTargetType: 'campaign',
    action: 'rejected',
    note: reason,
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedCampaign;
};

// Admin: Creative Moderation
export const getPendingCreatives = async () => {
  return CampaignsRepository.findPendingCreatives();
};

export const approveCreative = async (
  adminUserId: string | Types.ObjectId,
  creativeId: string
) => {
  const creative = await CampaignsRepository.findAdCreativeById(creativeId);
  if (!creative) {
    throw new Error('Creative not found');
  }

  const updatedCreative = await CampaignsRepository.updateAdCreative(creativeId, {
    moderationStatus: 'approved',
    status: 'active',
  });

  await ModerationRepository.createReviewLog({
    advertiserId: creative.advertiserId,
    campaignId: creative.campaignId,
    adGroupId: creative.adGroupId,
    creativeId: creative._id,
    reviewTargetType: 'creative',
    action: 'approved',
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedCreative;
};

export const rejectCreative = async (
  adminUserId: string | Types.ObjectId,
  creativeId: string,
  reason?: string
) => {
  const creative = await CampaignsRepository.findAdCreativeById(creativeId);
  if (!creative) {
    throw new Error('Creative not found');
  }

  const updatedCreative = await CampaignsRepository.updateAdCreative(creativeId, {
    moderationStatus: 'rejected',
    status: 'paused',
    moderationNotes: reason,
  });

  await ModerationRepository.createReviewLog({
    advertiserId: creative.advertiserId,
    campaignId: creative.campaignId,
    adGroupId: creative.adGroupId,
    creativeId: creative._id,
    reviewTargetType: 'creative',
    action: 'rejected',
    note: reason,
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedCreative;
};

export const requestCreativeChanges = async (
  adminUserId: string | Types.ObjectId,
  creativeId: string,
  note?: string
) => {
  const creative = await CampaignsRepository.findAdCreativeById(creativeId);
  if (!creative) {
    throw new Error('Creative not found');
  }

  const updatedCreative = await CampaignsRepository.updateAdCreative(creativeId, {
    moderationStatus: 'changes_requested',
    status: 'paused',
    moderationNotes: note,
  });

  await ModerationRepository.createReviewLog({
    advertiserId: creative.advertiserId,
    campaignId: creative.campaignId,
    adGroupId: creative.adGroupId,
    creativeId: creative._id,
    reviewTargetType: 'creative',
    action: 'changes_requested',
    note,
    reviewedBy: new Types.ObjectId(adminUserId),
  });

  return updatedCreative;
};
