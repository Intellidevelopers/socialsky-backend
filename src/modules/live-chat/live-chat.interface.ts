import { Document, Types } from 'mongoose';

export interface ILiveComment extends Document {
  stream: Types.ObjectId;
  user: Types.ObjectId;
  message: string;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}
