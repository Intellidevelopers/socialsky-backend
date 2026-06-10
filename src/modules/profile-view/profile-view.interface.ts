import { Document, Types } from 'mongoose';

export interface IProfileView extends Document {
  viewer: Types.ObjectId;
  profileOwner: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
