import { Document, Types } from 'mongoose';

export interface IAdvertiserAccount extends Document {
  userId: Types.ObjectId;
  businessName: string;
  businessEmail: string;
  businessPhone?: string;
  businessCategory?: string;
  websiteUrl?: string;
  country?: string;
  verificationStatus: 'pending' | 'approved' | 'rejected';
  verificationNotes?: string;
  status: 'active' | 'suspended' | 'under_review';
  createdAt: Date;
  updatedAt: Date;
}
