import mongoose, { Schema } from 'mongoose';
import { ISecurityEmail } from './password-security.interface';

const securityEmailSchema = new Schema<ISecurityEmail>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    type: { type: String, enum: ['security', 'alert'], required: true },
    unread: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const SecurityEmail = mongoose.model<ISecurityEmail>('SecurityEmail', securityEmailSchema);
