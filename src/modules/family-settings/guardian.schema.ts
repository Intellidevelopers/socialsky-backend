import mongoose, { Schema, Types } from 'mongoose';

export interface GuardianPair {
  guardian: Types.ObjectId;
  teen: Types.ObjectId;
  invitedBy: Types.ObjectId;
  recipient: Types.ObjectId;
  key: string;
  state: 'pending' | 'active';
  expiresAt?: Date;
  proposal?: { id: string; dailyMinutes?: number; privateAccount?: boolean; messageRequests?: 'everyone' | 'followers' | 'nobody' };
}

const proposal = new Schema({
  id: { type: String, required: true }, dailyMinutes: Number, privateAccount: Boolean,
  messageRequests: { type: String, enum: ['everyone', 'followers', 'nobody'] },
}, { _id: false });
const schema = new Schema<GuardianPair>({
  guardian: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  teen: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  key: { type: String, required: true, unique: true },
  state: { type: String, enum: ['pending', 'active'], required: true },
  expiresAt: Date, proposal: { type: proposal, default: undefined },
}, { timestamps: true });
export const GuardianPairModel = mongoose.model<GuardianPair>('GuardianPair', schema);
