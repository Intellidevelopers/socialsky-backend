import { Document } from 'mongoose';

export interface IUser extends Document {
  fullName?: string;
  username?: string;
  email: string;
  password: string;
  isEmailVerified: boolean;
  pushToken?: string;
  profilePhoto?: string;
  interests?: string[];
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  createdAt: Date;
  updatedAt: Date;
}
