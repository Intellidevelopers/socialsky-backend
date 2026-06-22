import { Document, Types } from 'mongoose';

export interface IAdCampaign extends Document {
  advertiserId: Types.ObjectId;
  name: string;
  objective: 'reach' | 'traffic' | 'video_views' | 'engagement' | 'app_installs';
  budgetType: 'daily' | 'lifetime';
  totalBudget: number;
  dailyBudget?: number;
  spentAmount: number;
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
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface IAdGroup extends Document {
  campaignId: Types.ObjectId;
  advertiserId: Types.ObjectId;
  name: string;
  placements: ('feed' | 'reel')[];
  status: 'draft' | 'active' | 'paused' | 'archived';
  targeting: {
    countries?: string[];
    states?: string[];
    cities?: string[];
    ageMin?: number;
    ageMax?: number;
    genders?: ('male' | 'female' | 'all')[];
    interests?: string[];
    languages?: string[];
  };
  budgetType: 'daily' | 'lifetime';
  dailyBudget?: number;
  lifetimeBudget?: number;
  bidStrategy: 'auto_cpm' | 'auto_cpc' | 'auto_cpv';
  billingEvent: 'impression' | 'click' | 'video_view';
  pacing: 'standard' | 'accelerated';
  startDate: Date;
  endDate?: Date;
  spentAmount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface IAdCreative extends Document {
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
  moderationStatus: 'pending_review' | 'approved' | 'rejected' | 'changes_requested';
  moderationNotes?: string;
  status: 'draft' | 'ready' | 'active' | 'paused' | 'archived';
  createdAt: Date;
  updatedAt: Date;
}
