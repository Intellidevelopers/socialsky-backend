import { Document, Types } from 'mongoose';

export interface IUser extends Document {
  fullName?: string;
  username?: string;
  email: string;
  password: string;
  isEmailVerified: boolean;
  pushToken?: string;
  profilePhoto?: string;
  coverImage?: string;
  bio?: string;
  location?: {
    country: string;
    state: string;
    city?: string;
  };
  link1?: string;
  link2?: string;
  interests?: string[];
  storyNotificationsFrom?: Types.ObjectId[]; // Users current user wants notifications from
  createdAt: Date;
  updatedAt: Date;
}
