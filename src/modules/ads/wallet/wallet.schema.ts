import mongoose, { Schema } from 'mongoose';
import { IAdvertiserWallet, IAdvertiserWalletTransaction, IAdvertiserPayment } from './wallet.interface';

const advertiserWalletSchema = new Schema<IAdvertiserWallet>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true, unique: true },
    currency: { type: String, enum: ['NGN'], default: 'NGN' },
    balance: { type: Number, default: 0 },
    totalFunded: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    totalRefunded: { type: Number, default: 0 },
    totalPromoCredits: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['active', 'suspended', 'under_review'],
      default: 'active',
    },
  },
  { timestamps: true }
);

const advertiserWalletTransactionSchema = new Schema<IAdvertiserWalletTransaction>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'AdvertiserWallet', required: true },
    type: { type: String, enum: ['credit', 'debit'], required: true },
    category: {
      type: String,
      enum: [
        'wallet_funding',
        'campaign_spend',
        'refund',
        'promo_credit',
        'manual_adjustment',
        'failed_charge_reversal',
      ],
      required: true,
    },
    amount: { type: Number, required: true },
    balanceBefore: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'success', 'failed'],
      default: 'pending',
    },
    reference: { type: String, required: true, unique: true },
    paymentProvider: { type: String, enum: ['paystack', 'flutterwave'], default: null },
    campaignId: { type: Schema.Types.ObjectId, ref: 'AdCampaign', default: null },
    adGroupId: { type: Schema.Types.ObjectId, ref: 'AdGroup', default: null },
    deliveryBatchId: { type: Schema.Types.ObjectId, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const advertiserPaymentSchema = new Schema<IAdvertiserPayment>(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'AdvertiserAccount', required: true },
    walletId: { type: Schema.Types.ObjectId, ref: 'AdvertiserWallet', required: true },
    provider: { type: String, enum: ['paystack', 'flutterwave'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, enum: ['NGN'], default: 'NGN' },
    reference: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['pending', 'success', 'failed'],
      default: 'pending',
    },
    rawWebhookPayload: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

export const AdvertiserWallet = mongoose.model<IAdvertiserWallet>(
  'AdvertiserWallet',
  advertiserWalletSchema
);

export const AdvertiserWalletTransaction = mongoose.model<IAdvertiserWalletTransaction>(
  'AdvertiserWalletTransaction',
  advertiserWalletTransactionSchema
);

export const AdvertiserPayment = mongoose.model<IAdvertiserPayment>(
  'AdvertiserPayment',
  advertiserPaymentSchema
);
