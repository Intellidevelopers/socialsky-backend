import { Document, Types } from 'mongoose';

export interface IReport extends Document {
  _id: Types.ObjectId;
  reporter: Types.ObjectId;
  targetType: 'post' | 'reel' | 'comment' | 'user';
  targetId: Types.ObjectId;
  reason: string;
  description?: string;
  status: 'pending' | 'reviewed' | 'resolved' | 'dismissed';
  decision?: string;
  reviewer?: Types.ObjectId;
  decidedAt?: Date;
  appeal?: {
    status: 'pending' | 'resolved' | 'dismissed';
    reason: string;
    reviewer?: Types.ObjectId;
    decision?: string;
    decidedAt?: Date;
    createdAt: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}
