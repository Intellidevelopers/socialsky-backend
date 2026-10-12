import { Document, Types } from 'mongoose';

export interface IShare extends Document {
  _id: Types.ObjectId;
  sender: Types.ObjectId;
  recipient?: Types.ObjectId;
  chat?: Types.ObjectId;
  type: 'post' | 'reel' | 'profile';
  targetId: Types.ObjectId;
  channel: 'chat' | 'copy_link' | 'external';
  status: 'intent' | 'completed';
  message?: string;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
