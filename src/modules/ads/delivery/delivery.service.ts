import * as CampaignsRepository from '../campaigns/campaigns.repository';
import * as WalletRepository from '../wallet/wallet.repository';
import { Types } from 'mongoose';

export const getEligibleAds = async (
  viewerUserId: string,
  placement: 'feed' | 'reel',
  options: { country?: string; state?: string; city?: string; age?: number; gender?: string; interests?: string[] } = {}
) => {
  // Find active campaigns with approved status
  const activeCampaigns = await CampaignsRepository.AdCampaign.find({
    status: 'active',
    reviewStatus: 'approved',
  }).populate('advertiserId');

  const eligibleAds: any[] = [];

  for (const campaign of activeCampaigns) {
    // Check wallet balance
    const wallet = await WalletRepository.findWalletByAdvertiserId(campaign.advertiserId);
    if (!wallet || wallet.balance <= 0) {
      continue;
    }

    // Check campaign budget
    if (campaign.budgetType === 'lifetime' && campaign.spentAmount >= campaign.totalBudget) {
      continue;
    }

    // Check date range
    const now = new Date();
    if (now < campaign.startDate) continue;
    if (campaign.endDate && now > campaign.endDate) continue;

    // Get ad groups for this campaign and placement
    const adGroups = await CampaignsRepository.findAdGroupsByCampaignId(campaign._id);
    for (const adGroup of adGroups) {
      if (!adGroup.placements.includes(placement)) continue;
      if (adGroup.status !== 'active') continue;

      // Check targeting (demo implementation)
      let isTargetMatch = true;
      if ((adGroup.targeting.countries && adGroup.targeting.countries.length > 0) && options.country) {
        if (!adGroup.targeting.countries.includes(options.country)) {
          isTargetMatch = false;
        }
      }

      if (!isTargetMatch) continue;

      // Get approved creatives
      const creatives = await CampaignsRepository.findAdCreativesByAdGroupId(adGroup._id);
      for (const creative of creatives) {
        if (creative.moderationStatus !== 'approved') continue;
        if (creative.status !== 'active') continue;
        if (creative.placementType !== placement) continue;

        eligibleAds.push({
          campaign,
          adGroup,
          creative,
        });
      }
    }
  }

  // Shuffle and return (simple rotation)
  return eligibleAds.sort(() => Math.random() - 0.5);
};

export const getFeedAd = async (viewerUserId: string, options: any = {}) => {
  const ads = await getEligibleAds(viewerUserId, 'feed', options);
  return ads[0] || null;
};

export const getReelAd = async (viewerUserId: string, options: any = {}) => {
  const ads = await getEligibleAds(viewerUserId, 'reel', options);
  return ads[0] || null;
};
