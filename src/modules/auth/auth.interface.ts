import { Document } from 'mongoose';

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
  interests?: string[];
  createdAt: Date;
  updatedAt: Date;
}
