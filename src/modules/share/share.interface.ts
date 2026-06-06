import { Document, Types } from 'mongoose';

export interface IShare extends Document {
  _id: Types.ObjectId;
  sender: Types.ObjectId;
  recipient: Types.ObjectId;
  chat: Types.ObjectId;
  type: 'post' | 'reel' | 'profile';
  targetId: Types.ObjectId;
  message?: string;
  createdAt: Date;
  updatedAt: Date;
}
