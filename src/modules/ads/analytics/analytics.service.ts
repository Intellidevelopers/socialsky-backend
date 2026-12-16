import * as AnalyticsRepository from './analytics.repository';
import * as CampaignsRepository from '../campaigns/campaigns.repository';
import * as AdvertiserRepository from '../advertiser/advertiser.repository';
import { Types } from 'mongoose';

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
