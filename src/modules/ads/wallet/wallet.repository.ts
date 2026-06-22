import { AdvertiserWallet, AdvertiserWalletTransaction, AdvertiserPayment } from './wallet.schema';
import { Types } from 'mongoose';
import crypto from 'crypto';

export const createWallet = async (advertiserId: Types.ObjectId) => {
  const wallet = new AdvertiserWallet({ advertiserId });
  return wallet.save();
};

export const findWalletByAdvertiserId = async (advertiserId: string | Types.ObjectId) => {
  return AdvertiserWallet.findOne({ advertiserId });
};

export const updateWallet = async (
  id: string | Types.ObjectId,
  data: Partial<{
    balance: number;
    totalFunded: number;
    totalSpent: number;
    totalRefunded: number;
    totalPromoCredits: number;
    status: 'active' | 'suspended' | 'under_review';
  }>
) => {
  return AdvertiserWallet.findByIdAndUpdate(id, data, { returnDocument: 'after' });
};

export const createTransaction = async (data: {
  advertiserId: Types.ObjectId;
  walletId: Types.ObjectId;
  type: 'credit' | 'debit';
  category:
    | 'wallet_funding'
    | 'campaign_spend'
    | 'refund'
    | 'promo_credit'
    | 'manual_adjustment'
    | 'failed_charge_reversal';
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  status?: 'pending' | 'success' | 'failed';
  reference?: string;
  paymentProvider?: 'paystack' | 'flutterwave';
  campaignId?: Types.ObjectId;
  adGroupId?: Types.ObjectId;
  deliveryBatchId?: Types.ObjectId;
  metadata?: Record<string, any>;
}) => {
  const transaction = new AdvertiserWalletTransaction({
    ...data,
    reference: data.reference || `TXN-${crypto.randomBytes(16).toString('hex')}`,
    status: data.status || 'success',
  });
  return transaction.save();
};

export const findTransactionsByWalletId = async (
  walletId: string | Types.ObjectId,
  options: { page?: number; limit?: number } = {}
) => {
  const page = options.page || 1;
  const limit = options.limit || 20;
  const skip = (page - 1) * limit;
  
  const [transactions, total] = await Promise.all([
    AdvertiserWalletTransaction.find({ walletId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    AdvertiserWalletTransaction.countDocuments({ walletId }),
  ]);

  return {
    transactions,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const createPayment = async (data: {
  advertiserId: Types.ObjectId;
  walletId: Types.ObjectId;
  provider: 'paystack' | 'flutterwave';
  amount: number;
  reference: string;
  currency?: 'NGN';
  status?: 'pending' | 'success' | 'failed';
  rawWebhookPayload?: any;
}) => {
  const payment = new AdvertiserPayment(data);
  return payment.save();
};

export const findPaymentByReference = async (reference: string) => {
  return AdvertiserPayment.findOne({ reference });
};

export const updatePayment = async (
  id: string | Types.ObjectId,
  data: Partial<{
    status: 'pending' | 'success' | 'failed';
    rawWebhookPayload?: any;
  }>
) => {
  return AdvertiserPayment.findByIdAndUpdate(id, data, { returnDocument: 'after' });
};
