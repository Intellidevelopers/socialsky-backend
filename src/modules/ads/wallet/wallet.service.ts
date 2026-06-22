import * as WalletRepository from './wallet.repository';
import * as AdvertiserRepository from '../advertiser/advertiser.repository';
import { Types } from 'mongoose';
import crypto from 'crypto';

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

export const initiateWalletFunding = async (
  userId: string | Types.ObjectId,
  data: { amount: number; provider: 'paystack' | 'flutterwave' }
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const wallet = await WalletRepository.findWalletByAdvertiserId(advertiser._id);
  if (!wallet) {
    throw new Error('Wallet not found');
  }

  const reference = `WALLET-FUND-${crypto.randomBytes(12).toString('hex')}`;

  // Create payment record
  await WalletRepository.createPayment({
    advertiserId: advertiser._id,
    walletId: wallet._id,
    provider: data.provider,
    amount: data.amount,
    reference,
  });

  // For demo purposes, return payment URL as a placeholder
  // In production, you'd call Paystack/Flutterwave API to get actual payment URL
  return {
    paymentUrl: `https://demo.payment.provider/pay/${reference}`,
    reference,
  };
};

export const verifyWalletFunding = async (
  userId: string | Types.ObjectId,
  reference: string
) => {
  const advertiser = await AdvertiserRepository.findAdvertiserByUserId(userId);
  if (!advertiser) {
    throw new Error('Advertiser account not found');
  }

  const payment = await WalletRepository.findPaymentByReference(reference);
  if (!payment) {
    throw new Error('Payment not found');
  }

  if (payment.advertiserId.toString() !== advertiser._id.toString()) {
    throw new Error('Unauthorized');
  }

  if (payment.status === 'success') {
    return { status: 'success', message: 'Payment already verified' };
  }

  // For demo purposes, auto-verify payment
  // In production, you'd call Paystack/Flutterwave verify API
  const wallet = await WalletRepository.findWalletByAdvertiserId(advertiser._id);
  if (!wallet) {
    throw new Error('Wallet not found');
  }

  const balanceBefore = wallet.balance;
  const balanceAfter = balanceBefore + payment.amount;

  // Update payment status
  await WalletRepository.updatePayment(payment._id, {
    status: 'success',
    rawWebhookPayload: { demo: true },
  });

  // Update wallet
  await WalletRepository.updateWallet(wallet._id, {
    balance: balanceAfter,
    totalFunded: wallet.totalFunded + payment.amount,
  });

  // Create transaction
  await WalletRepository.createTransaction({
    advertiserId: advertiser._id,
    walletId: wallet._id,
    type: 'credit',
    category: 'wallet_funding',
    amount: payment.amount,
    balanceBefore,
    balanceAfter,
    reference: payment.reference,
    paymentProvider: payment.provider,
  });

  return { status: 'success', message: 'Wallet funded successfully' };
};

export const creditWallet = async (
  advertiserId: Types.ObjectId,
  amount: number,
  category: 'promo_credit' | 'refund' | 'manual_adjustment',
  reference: string,
  metadata?: Record<string, any>
) => {
  const wallet = await WalletRepository.findWalletByAdvertiserId(advertiserId);
  if (!wallet) {
    throw new Error('Wallet not found');
  }

  const balanceBefore = wallet.balance;
  const balanceAfter = balanceBefore + amount;

  let totalFunded = wallet.totalFunded;
  let totalRefunded = wallet.totalRefunded;
  let totalPromoCredits = wallet.totalPromoCredits;

  if (category === 'promo_credit') {
    totalPromoCredits += amount;
  } else if (category === 'refund') {
    totalRefunded += amount;
  } else {
    totalFunded += amount;
  }

  await WalletRepository.updateWallet(wallet._id, {
    balance: balanceAfter,
    totalFunded,
    totalRefunded,
    totalPromoCredits,
  });

  return WalletRepository.createTransaction({
    advertiserId,
    walletId: wallet._id,
    type: 'credit',
    category,
    amount,
    balanceBefore,
    balanceAfter,
    reference,
    metadata,
  });
};

export const debitWallet = async (
  advertiserId: Types.ObjectId,
  amount: number,
  category: 'campaign_spend' | 'manual_adjustment',
  reference: string,
  campaignId?: Types.ObjectId,
  adGroupId?: Types.ObjectId,
  metadata?: Record<string, any>
) => {
  const wallet = await WalletRepository.findWalletByAdvertiserId(advertiserId);
  if (!wallet) {
    throw new Error('Wallet not found');
  }

  if (wallet.balance < amount) {
    throw new Error('Insufficient wallet balance');
  }

  const balanceBefore = wallet.balance;
  const balanceAfter = balanceBefore - amount;

  await WalletRepository.updateWallet(wallet._id, {
    balance: balanceAfter,
    totalSpent: wallet.totalSpent + amount,
  });

  return WalletRepository.createTransaction({
    advertiserId,
    walletId: wallet._id,
    type: 'debit',
    category,
    amount,
    balanceBefore,
    balanceAfter,
    reference,
    campaignId,
    adGroupId,
    metadata,
  });
};
