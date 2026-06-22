import * as AnalyticsRepository from './analytics.repository';
import * as CampaignsRepository from '../campaigns/campaigns.repository';
import * as WalletService from '../wallet/wallet.service';
import * as AdvertiserRepository from '../advertiser/advertiser.repository';
import { Types } from 'mongoose';
import crypto from 'crypto';

export const recordDeliveryEvent = async (
  data: {
    campaignId: string;
    adGroupId: string;
    creativeId: string;
    placement: 'feed' | 'reel';
    eventType: 'impression' | 'click' | 'video_view' | 'profile_visit' | 'cta_click';
    viewerUserId?: string;
    sessionId?: string;
  }
) => {
  const campaign = await CampaignsRepository.findCampaignById(data.campaignId);
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  const adGroup = await CampaignsRepository.findAdGroupById(data.adGroupId);
  if (!adGroup) {
    throw new Error('Ad group not found');
  }

  const creative = await CampaignsRepository.findAdCreativeById(data.creativeId);
  if (!creative) {
    throw new Error('Creative not found');
  }

  // Calculate cost (demo CPM rates)
  const cpmRate = data.placement === 'feed' ? 800 : 1200; // NGN per 1000 impressions
  const costCharged = data.eventType === 'impression' ? cpmRate / 1000 : 0;

  // Create delivery event
  await AnalyticsRepository.createDeliveryEvent({
    advertiserId: campaign.advertiserId,
    campaignId: new Types.ObjectId(data.campaignId),
    adGroupId: new Types.ObjectId(data.adGroupId),
    creativeId: new Types.ObjectId(data.creativeId),
    placement: data.placement,
    eventType: data.eventType,
    viewerUserId: data.viewerUserId ? new Types.ObjectId(data.viewerUserId) : undefined,
    sessionId: data.sessionId,
    costCharged,
  });

  // Only debit wallet for impressions (for demo)
  if (costCharged > 0) {
    try {
      await WalletService.debitWallet(
        campaign.advertiserId,
        costCharged,
        'campaign_spend',
        `SPEND-${crypto.randomBytes(8).toString('hex')}`,
        new Types.ObjectId(data.campaignId),
        new Types.ObjectId(data.adGroupId)
      );

      // Update campaign spent amount
      await CampaignsRepository.updateCampaign(data.campaignId, {
        spentAmount: campaign.spentAmount + costCharged,
      });

      // Update ad group spent amount
      await CampaignsRepository.updateAdGroup(data.adGroupId, {
        spentAmount: adGroup.spentAmount + costCharged,
      });
    } catch (error) {
      // If wallet debit fails, pause campaign
      await CampaignsRepository.updateCampaign(data.campaignId, {
        status: 'out_of_budget',
      });
      throw error;
    }
  }

  // Update daily analytics
  const today = new Date().toISOString().split('T')[0];
  
  const updateData: any = { spend: costCharged };
  switch (data.eventType) {
    case 'impression':
      updateData.impressions = 1;
      break;
    case 'click':
      updateData.clicks = 1;
      break;
    case 'video_view':
      updateData.videoViews = 1;
      break;
    case 'profile_visit':
      updateData.profileVisits = 1;
      break;
    case 'cta_click':
      updateData.ctaClicks = 1;
      break;
  }

  // Update at all levels
  await AnalyticsRepository.upsertDailyAnalytics(
    {
      advertiserId: campaign.advertiserId,
      campaignId: new Types.ObjectId(data.campaignId),
      date: today,
    },
    updateData
  );

  await AnalyticsRepository.upsertDailyAnalytics(
    {
      advertiserId: campaign.advertiserId,
      campaignId: new Types.ObjectId(data.campaignId),
      adGroupId: new Types.ObjectId(data.adGroupId),
      date: today,
    },
    updateData
  );

  await AnalyticsRepository.upsertDailyAnalytics(
    {
      advertiserId: campaign.advertiserId,
      campaignId: new Types.ObjectId(data.campaignId),
      adGroupId: new Types.ObjectId(data.adGroupId),
      creativeId: new Types.ObjectId(data.creativeId),
      date: today,
    },
    updateData
  );
};

export const getCampaignAnalytics = async (
  userId: string | Types.ObjectId,
  campaignId: string,
  options: { startDate?: string; endDate?: string } = {}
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

  return AnalyticsRepository.getDailyAnalytics({
    campaignId: new Types.ObjectId(campaignId),
    startDate: options.startDate,
    endDate: options.endDate,
  });
};

export const getWalletSpendAnalytics = async (
  userId: string | Types.ObjectId,
  options: { startDate?: string; endDate?: string } = {}
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  return AnalyticsRepository.getDailyAnalytics({
    advertiserId: advertiser._id,
    startDate: options.startDate,
    endDate: options.endDate,
  });
};
