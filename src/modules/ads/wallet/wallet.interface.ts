import { Document, Types } from 'mongoose';

export interface IAdvertiserWallet extends Document {
  advertiserId: Types.ObjectId;
  currency: 'NGN';
  balance: number;
  totalFunded: number;
  totalSpent: number;
  totalRefunded: number;
  totalPromoCredits: number;
  status: 'active' | 'suspended' | 'under_review';
  createdAt: Date;
  updatedAt: Date;
}

export interface IAdvertiserWalletTransaction extends Document {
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
  status: 'pending' | 'success' | 'failed';
  reference: string;
  paymentProvider?: 'paystack' | 'flutterwave';
  campaignId?: Types.ObjectId;
  adGroupId?: Types.ObjectId;
  deliveryBatchId?: Types.ObjectId;
  metadata?: Record<string, any>;
  createdAt: Date;
}

export interface IAdvertiserPayment extends Document {
  advertiserId: Types.ObjectId;
  walletId: Types.ObjectId;
  provider: 'paystack' | 'flutterwave';
  amount: number;
  currency: 'NGN';
  reference: string;
  status: 'pending' | 'success' | 'failed';
  rawWebhookPayload?: any;
  createdAt: Date;
  updatedAt: Date;
}
