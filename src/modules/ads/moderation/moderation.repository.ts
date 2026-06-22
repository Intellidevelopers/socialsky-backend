import { AdReviewLog } from './moderation.schema';
import { Types } from 'mongoose';

export const createReviewLog = async (data: {
  advertiserId: Types.ObjectId;
  campaignId?: Types.ObjectId;
  adGroupId?: Types.ObjectId;
  creativeId?: Types.ObjectId;
  reviewTargetType: 'advertiser' | 'campaign' | 'creative';
  action: 'approved' | 'rejected' | 'changes_requested' | 'suspended';
  reasonCode?: string;
  note?: string;
  reviewedBy: Types.ObjectId;
}) => {
  const log = new AdReviewLog(data);
  return log.save();
};

export const findReviewLogs = async (
  filter: any,
  options: { page?: number; limit?: number } = {}
) => {
  const page = options.page || 1;
  const limit = options.limit || 20;
  const skip = (page - 1) * limit;

  return AdReviewLog.find(filter)
    .sort({ reviewedAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('reviewedBy', 'username email');
};
