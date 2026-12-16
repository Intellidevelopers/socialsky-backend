import * as CampaignsRepository from '../campaigns/campaigns.repository';
import { AdvertiserWallet } from '../wallet/wallet.schema';

export const getEligibleAds = async (
  viewerUserId?: string,
  placement: 'feed' | 'reel' = 'feed',
  options: { country?: string; state?: string; city?: string; age?: number; gender?: string; interests?: string[] } = {}
) => {
  const now = new Date();
  const campaigns = await CampaignsRepository.AdCampaign.find({
    status: 'active', reviewStatus: 'approved', startDate: { $lte: now },
    $or: [{ endDate: null }, { endDate: { $gte: now } }],
  }).select('advertiserId budgetType spentAmount totalBudget').populate({
    path: 'advertiserId', select: 'businessName userId',
    populate: { path: 'userId', select: 'profilePhoto' },
  }).lean();
  const active = campaigns.filter(c => c.advertiserId &&
    (c.budgetType !== 'lifetime' || c.spentAmount < c.totalBudget));
  if (!active.length) return [];
  const wallets = await AdvertiserWallet.find({
    advertiserId: { $in: active.map(c => c.advertiserId._id) }, balance: { $gt: 0 },
  }).select('advertiserId').lean();
  const funded = new Set(wallets.map(row => String(row.advertiserId)));
  const campaignsById = new Map(active.filter(c => funded.has(String(c.advertiserId._id)))
    .map(c => [String(c._id), c]));
  if (!campaignsById.size) return [];
  const groups = await CampaignsRepository.AdGroup.find({
    campaignId: { $in: [...campaignsById.keys()] }, status: 'active', placements: placement,
  }).select('campaignId advertiserId targeting.countries').lean();
  const groupsById = new Map(groups.filter(group => {
    const campaign = campaignsById.get(String(group.campaignId));
    const countries = group.targeting?.countries;
    return campaign && String(group.advertiserId) === String(campaign.advertiserId._id)
      && (!options.country || !countries?.length || countries.includes(options.country));
  }).map(group => [String(group._id), group]));
  if (!groupsById.size) return [];
  const creatives = await CampaignsRepository.AdCreative.find({
    adGroupId: { $in: [...groupsById.keys()] }, status: 'active', moderationStatus: 'approved', placementType: placement,
  }).select('campaignId advertiserId adGroupId mediaUrl creativeType headline caption ctaLabel destinationUrl').lean();

  const eligibleAds = [];
  for (const creative of creatives) {
    const group = groupsById.get(String(creative.adGroupId));
    if (!group || String(creative.campaignId) !== String(group.campaignId)
        || String(creative.advertiserId) !== String(group.advertiserId)) continue;
    const campaign = campaignsById.get(String(group.campaignId))!;
    const advertiser = campaign.advertiserId as any;
    eligibleAds.push({
      campaignId: campaign._id, adGroupId: group._id, creativeId: creative._id,
      brandName: advertiser.businessName || 'Sponsored',
      brandLogo: advertiser.userId?.profilePhoto || 'https://picsum.photos/100',
      mediaUrl: creative.mediaUrl, creativeType: creative.creativeType, headline: creative.headline,
      caption: creative.caption, ctaLabel: creative.ctaLabel, destinationUrl: creative.destinationUrl,
    });
  }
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
