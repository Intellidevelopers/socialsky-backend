import { AdvertiserAccount } from './advertiser.schema';
import { Types } from 'mongoose';

export const createAdvertiser = async (data: {
  userId: Types.ObjectId;
  businessName: string;
  businessEmail: string;
  businessPhone?: string;
  businessCategory?: string;
  websiteUrl?: string;
  country?: string;
}) => {
  const advertiser = new AdvertiserAccount(data);
  return advertiser.save();
};

export const findAdvertiserByUserId = async (userId: string | Types.ObjectId) => {
  return AdvertiserAccount.findOne({ userId });
};

export const findAdvertiserById = async (id: string | Types.ObjectId) => {
  return AdvertiserAccount.findById(id);
};

export const updateAdvertiser = async (
  id: string | Types.ObjectId,
  data: Partial<{
    businessName: string;
    businessEmail: string;
    businessPhone?: string;
    businessCategory?: string;
    websiteUrl?: string;
    country?: string;
    verificationStatus?: 'pending' | 'approved' | 'rejected';
    verificationNotes?: string;
    status?: 'active' | 'suspended' | 'under_review';
  }>
) => {
  return AdvertiserAccount.findByIdAndUpdate(id, data, { returnDocument: 'after' });
};

export const findPendingAdvertisers = async () => {
  return AdvertiserAccount.find({ verificationStatus: 'pending' });
};
