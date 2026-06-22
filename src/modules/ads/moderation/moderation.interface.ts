import { Document, Types } from 'mongoose';

export interface IAdReviewLog extends Document {
  advertiserId: Types.ObjectId;
  campaignId?: Types.ObjectId;
  adGroupId?: Types.ObjectId;
  creativeId?: Types.ObjectId;
  reviewTargetType: 'advertiser' | 'campaign' | 'creative';
  action: 'approved' | 'rejected' | 'changes_requested' | 'suspended';
  reasonCode?: string;
  note?: string;
  reviewedBy: Types.ObjectId;
  reviewedAt: Date;
}
