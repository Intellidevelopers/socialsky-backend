import mongoose, { Schema } from 'mongoose';
import { IAdvertiserAccount } from './advertiser.interface';

const advertiserAccountSchema = new Schema<IAdvertiserAccount>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    businessName: { type: String, required: true },
    businessEmail: { type: String, required: true },
    businessPhone: { type: String, default: null },
    businessCategory: { type: String, default: null },
    websiteUrl: { type: String, default: null },
    country: { type: String, default: null },
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    verificationNotes: { type: String, default: null },
    status: {
      type: String,
      enum: ['active', 'suspended', 'under_review'],
      default: 'under_review',
    },
  },
  { timestamps: true }
);

export const AdvertiserAccount = mongoose.model<IAdvertiserAccount>(
  'AdvertiserAccount',
  advertiserAccountSchema
);
