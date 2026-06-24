import * as CampaignsRepository from '../campaigns/campaigns.repository';
import * as WalletRepository from '../wallet/wallet.repository';
import { Types } from 'mongoose';

export const getEligibleAds = async (
  viewerUserId?: string,
  placement: 'feed' | 'reel' = 'feed',
  options: { country?: string; state?: string; city?: string; age?: number; gender?: string; interests?: string[] } = {}
) => {
  console.log(`[getEligibleAds] Looking for ${placement} ads...`);
  
  // Find active campaigns with approved status
  const activeCampaigns = await CampaignsRepository.AdCampaign.find({
    status: 'active',
    reviewStatus: 'approved',
  }).populate({
    path: 'advertiserId',
    populate: {
      path: 'userId',
      select: 'profilePhoto'
    }
  });
  console.log(`[getEligibleAds] Found ${activeCampaigns.length} active/approved campaigns`);

  const eligibleAds: any[] = [];

  for (const campaign of activeCampaigns) {
    console.log(`[getEligibleAds] Checking campaign ${campaign._id} (${campaign.name})`);
    
    // Check wallet balance
    const wallet = await WalletRepository.findWalletByAdvertiserId(campaign.advertiserId);
    if (!wallet) {
      console.log(`[getEligibleAds] No wallet found for campaign ${campaign._id}`);
      continue;
    }
    if (wallet.balance <= 0) {
      console.log(`[getEligibleAds] Wallet balance too low for campaign ${campaign._id}: ${wallet.balance}`);
      continue;
    }
    console.log(`[getEligibleAds] Wallet OK: ${wallet.balance}`);

    // Check campaign budget
    if (campaign.budgetType === 'lifetime' && campaign.spentAmount >= campaign.totalBudget) {
      console.log(`[getEligibleAds] Campaign out of budget: spent ${campaign.spentAmount}, total ${campaign.totalBudget}`);
      continue;
    }

    // Check date range
    const now = new Date();
    if (now < campaign.startDate) {
      console.log(`[getEligibleAds] Campaign hasn't started yet: ${campaign.startDate}`);
      continue;
    }
    if (campaign.endDate && now > campaign.endDate) {
      console.log(`[getEligibleAds] Campaign has ended: ${campaign.endDate}`);
      continue;
    }
    console.log(`[getEligibleAds] Date range OK`);

    // Get ad groups for this campaign and placement
    const adGroups = await CampaignsRepository.findAdGroupsByCampaignId(campaign._id);
    console.log(`[getEligibleAds] Found ${adGroups.length} ad groups for campaign`);
    
    for (const adGroup of adGroups) {
      console.log(`[getEligibleAds] Checking ad group ${adGroup._id} (${adGroup.name})`);
      
      if (!adGroup.placements.includes(placement)) {
        console.log(`[getEligibleAds] Ad group doesn't support ${placement} placement`);
        continue;
      }
      if (adGroup.status !== 'active') {
        console.log(`[getEligibleAds] Ad group not active: ${adGroup.status}`);
        continue;
      }

      // Check targeting (demo implementation)
      let isTargetMatch = true;
      if ((adGroup.targeting.countries && adGroup.targeting.countries.length > 0) && options.country) {
        if (!adGroup.targeting.countries.includes(options.country)) {
          isTargetMatch = false;
        }
      }

      if (!isTargetMatch) {
        console.log(`[getEligibleAds] Targeting not matched`);
        continue;
      }

      // Get approved creatives
      const creatives = await CampaignsRepository.findAdCreativesByAdGroupId(adGroup._id);
      console.log(`[getEligibleAds] Found ${creatives.length} creatives for ad group`);
      
      for (const creative of creatives) {
        console.log(`[getEligibleAds] Checking creative ${creative._id}`);
        
        if (creative.moderationStatus !== 'approved') {
          console.log(`[getEligibleAds] Creative not approved: ${creative.moderationStatus}`);
          continue;
        }
        if (creative.status !== 'active') {
          console.log(`[getEligibleAds] Creative not active: ${creative.status}`);
          continue;
        }
        if (creative.placementType !== placement) {
          console.log(`[getEligibleAds] Creative placement type ${creative.placementType} doesn't match ${placement}`);
          continue;
        }

        // Format the ad for frontend
        const advertiser = campaign.advertiserId as any;
        const user = advertiser?.userId as any;
        
        eligibleAds.push({
          campaignId: campaign._id,
          adGroupId: adGroup._id,
          creativeId: creative._id,
          brandName: advertiser?.businessName || 'Sponsored',
          brandLogo: user?.profilePhoto || 'https://picsum.photos/100',
          mediaUrl: creative.mediaUrl,
          creativeType: creative.creativeType,
          headline: creative.headline,
          caption: creative.caption,
          ctaLabel: creative.ctaLabel,
          destinationUrl: creative.destinationUrl,
        });
        console.log(`[getEligibleAds] Added creative ${creative._id} to eligible ads`);
      }
    }
  }

  console.log(`[getEligibleAds] Total eligible ads: ${eligibleAds.length}`);
  // Shuffle and return (simple rotation)
  return eligibleAds.sort(() => Math.random() - 0.5);
};

export const getFeedAd = async (viewerUserId?: string, options: any = {}) => {
  const ads = await getEligibleAds(viewerUserId, 'feed', options);
  return ads[0] || null;
};

export const getReelAd = async (viewerUserId?: string, options: any = {}) => {
  const ads = await getEligibleAds(viewerUserId, 'reel', options);
  return ads[0] || null;
};
