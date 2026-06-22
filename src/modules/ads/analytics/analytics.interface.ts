import { Document, Types } from 'mongoose';

export interface IAdDeliveryEvent extends Document {
  advertiserId: Types.ObjectId;
  campaignId: Types.ObjectId;
  adGroupId: Types.ObjectId;
  creativeId: Types.ObjectId;
  placement: 'feed' | 'reel';
  eventType: 'impression' | 'click' | 'video_view' | 'profile_visit' | 'cta_click';
  viewerUserId?: Types.ObjectId;
  sessionId?: string;
  costCharged: number;
  currency: 'NGN';
  createdAt: Date;
}

export interface IAdAnalyticsDaily extends Document {
  advertiserId: Types.ObjectId;
  campaignId: Types.ObjectId;
  adGroupId?: Types.ObjectId;
  creativeId?: Types.ObjectId;
  date: string;
  impressions: number;
  clicks: number;
  videoViews: number;
  profileVisits: number;
  ctaClicks: number;
  spend: number;
  ctr: number;
  cpm?: number;
  cpc?: number;
  cpv?: number;
  createdAt: Date;
  updatedAt: Date;
}
