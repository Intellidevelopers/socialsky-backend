import * as AdvertiserRepository from './advertiser.repository';
import * as WalletRepository from '../wallet/wallet.repository';
import { Types } from 'mongoose';

export const createAdvertiser = async (
  userId: string | Types.ObjectId,
  data: {
    businessName: string;
    businessEmail: string;
    businessPhone?: string;
    businessCategory?: string;
    websiteUrl?: string;
    country?: string;
  }
) => {
  const existingAdvertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (existingAdvertiser) {
    throw new Error('Advertiser account already exists');
  }

  const advertiser = await AdvertiserRepository.createAdvertiser({
    userId: new Types.ObjectId(userId),
    ...data,
  });

  // Create wallet for new advertiser
  await WalletRepository.createWallet(advertiser._id);

  return advertiser;
};

export const getAdvertiser = async (userId: string | Types.ObjectId) => {
  return AdvertiserRepository.findAdvertiserByUserId(userId);
};

export const updateAdvertiser = async (
  userId: string | Types.ObjectId,
  data: Partial<{
    businessName: string;
    businessEmail: string;
    businessPhone?: string;
    businessCategory?: string;
    websiteUrl?: string;
    country?: string;
  }>
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  return AdvertiserRepository.updateAdvertiser(advertiser._id, { ...data, verificationStatus: 'pending', status: 'under_review' });
};

export const submitVerification = async (userId: string | Types.ObjectId) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  return AdvertiserRepository.updateAdvertiser(advertiser._id, {
    verificationStatus: 'pending',
    status: 'under_review',
  });
};
