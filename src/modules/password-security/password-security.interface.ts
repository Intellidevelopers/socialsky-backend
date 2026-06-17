import { Document, Types } from 'mongoose';

export interface ISecurityEmail extends Document {
  userId: Types.ObjectId;
  title: string;
  description: string;
  type: 'security' | 'alert';
  unread: boolean;
  createdAt: Date;
  updatedAt: Date;
}
