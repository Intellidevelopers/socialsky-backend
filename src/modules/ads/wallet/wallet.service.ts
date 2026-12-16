import * as WalletRepository from './wallet.repository';
import * as AdvertiserRepository from '../advertiser/advertiser.repository';
import { Types } from 'mongoose';

export const getWallet = async (userId: string | Types.ObjectId) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const wallet = await WalletRepository.findWalletByAdvertiserId(advertiser._id);
  if (!wallet) {
    throw new Error('Wallet not found');
  }

  return wallet;
};

export const getWalletTransactions = async (
  userId: string | Types.ObjectId,
  options: { page?: number; limit?: number } = {}
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const wallet = await WalletRepository.findWalletByAdvertiserId(advertiser._id);
  if (!wallet) {
    throw new Error('Wallet not found');
  }

  return WalletRepository.findTransactionsByWalletId(wallet._id, options);
};
