import { Document, Types } from 'mongoose';

export type WalletTransactionType = 'deposit' | 'withdraw' | 'gift_sent' | 'gift_received' | 'reward';

export interface IWallet extends Document {
  user: Types.ObjectId;
  balance: number;
  totalSpent: number;
  totalEarned: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface IWalletTransaction extends Document {
  user: Types.ObjectId;
  type: WalletTransactionType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  reference: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}
