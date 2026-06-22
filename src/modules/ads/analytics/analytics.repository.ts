import { AdDeliveryEvent, AdAnalyticsDaily } from './analytics.schema';
import { Types } from 'mongoose';

export const createDeliveryEvent = async (data: {
  advertiserId: Types.ObjectId;
  campaignId: Types.ObjectId;
  adGroupId: Types.ObjectId;
  creativeId: Types.ObjectId;
  placement: 'feed' | 'reel';
  eventType: 'impression' | 'click' | 'video_view' | 'profile_visit' | 'cta_click';
  viewerUserId?: Types.ObjectId;
  sessionId?: string;
  costCharged: number;
}) => {
  const event = new AdDeliveryEvent(data);
  return event.save();
};

export const findDeliveryEvents = async (
  filter: any,
  options: { page?: number; limit?: number } = {}
) => {
  const page = options.page || 1;
  const limit = options.limit || 100;
  const skip = (page - 1) * limit;

  return AdDeliveryEvent.find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);
};

export const getDailyAnalytics = async (
  filter: {
    advertiserId?: Types.ObjectId;
    campaignId?: Types.ObjectId;
    adGroupId?: Types.ObjectId;
    creativeId?: Types.ObjectId;
    startDate?: string;
    endDate?: string;
  }
) => {
  const query: any = {};
  if (filter.advertiserId) query.advertiserId = filter.advertiserId;
  if (filter.campaignId) query.campaignId = filter.campaignId;
  if (filter.adGroupId) query.adGroupId = filter.adGroupId;
  if (filter.creativeId) query.creativeId = filter.creativeId;
  if (filter.startDate || filter.endDate) {
    query.date = {};
    if (filter.startDate) query.date.$gte = filter.startDate;
    if (filter.endDate) query.date.$lte = filter.endDate;
  }

  const analytics = await AdAnalyticsDaily.find(query).sort({ date: 1 });

  // Calculate aggregated totals
  const totals = analytics.reduce(
    (acc, item) => ({
      impressions: acc.impressions + item.impressions,
      clicks: acc.clicks + item.clicks,
      videoViews: acc.videoViews + item.videoViews,
      profileVisits: acc.profileVisits + item.profileVisits,
      ctaClicks: acc.ctaClicks + item.ctaClicks,
      spend: acc.spend + item.spend,
    }),
    {
      impressions: 0,
      clicks: 0,
      videoViews: 0,
      profileVisits: 0,
      ctaClicks: 0,
      spend: 0,
    }
  );

  const ctr = totals.impressions > 0 ? (totals.clicks / totals.impressions) * 100 : 0;
  const cpm = totals.impressions > 0 ? (totals.spend / totals.impressions) * 1000 : null;
  const cpc = totals.clicks > 0 ? totals.spend / totals.clicks : null;
  const cpv = totals.videoViews > 0 ? totals.spend / totals.videoViews : null;

  return {
    daily: analytics,
    totals: {
      ...totals,
      ctr,
      cpm,
      cpc,
      cpv,
    },
  };
};

export const upsertDailyAnalytics = async (
  filter: {
    advertiserId: Types.ObjectId;
    campaignId: Types.ObjectId;
    adGroupId?: Types.ObjectId;
    creativeId?: Types.ObjectId;
    date: string;
  },
  data: {
    impressions?: number;
    clicks?: number;
    videoViews?: number;
    profileVisits?: number;
    ctaClicks?: number;
    spend?: number;
  }
) => {
  const existing = await AdAnalyticsDaily.findOne(filter);
  if (existing) {
    const update: any = {
      $inc: {
        impressions: data.impressions || 0,
        clicks: data.clicks || 0,
        videoViews: data.videoViews || 0,
        profileVisits: data.profileVisits || 0,
        ctaClicks: data.ctaClicks || 0,
        spend: data.spend || 0,
      },
    };
    return AdAnalyticsDaily.findByIdAndUpdate(existing._id, update, { returnDocument: 'after' });
  } else {
    const analytics = new AdAnalyticsDaily({
      ...filter,
      impressions: data.impressions || 0,
      clicks: data.clicks || 0,
      videoViews: data.videoViews || 0,
      profileVisits: data.profileVisits || 0,
      ctaClicks: data.ctaClicks || 0,
      spend: data.spend || 0,
      ctr: 0,
    });
    return analytics.save();
  }
};
