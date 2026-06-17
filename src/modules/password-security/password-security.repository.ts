import { User } from '../auth/auth.schema';
import { SecurityEmail } from './password-security.schema';
import { IUser } from '../auth/auth.interface';
import { ISecurityEmail } from './password-security.interface';
import { Types } from 'mongoose';

export const changePassword = async (userId: string, newPassword: string): Promise<IUser | null> => {
  const user = await User.findById(userId);
  if (!user) return null;
  user.password = newPassword;
  return user.save();
};

export const updateTwoFactorSettings = async (
  userId: string, 
  settings: Partial<IUser['passwordSecurity']>
): Promise<IUser | null> => {
  return User.findByIdAndUpdate(
    userId, 
    { $set: { passwordSecurity: settings } }, 
    { returnDocument: 'after' }
  );
};

export const updateSecurityEmailSettings = async (
  userId: string, 
  settings: Partial<IUser['passwordSecurity']['securityEmails']>
): Promise<IUser | null> => {
  const updateObj: any = {};
  for (const [key, value] of Object.entries(settings)) {
    updateObj[`passwordSecurity.securityEmails.${key}`] = value;
  }
  return User.findByIdAndUpdate(userId, { $set: updateObj }, { returnDocument: 'after' });
};

export const getUserPasswordSecurity = async (
  userId: string
): Promise<IUser['passwordSecurity'] | null> => {
  const user = await User.findById(userId).select('passwordSecurity');
  return user?.passwordSecurity || null;
};

// Security Email History Functions
export const createSecurityEmail = async (
  userId: string, 
  data: Pick<ISecurityEmail, 'title' | 'description' | 'type'>
): Promise<ISecurityEmail> => {
  const securityEmail = new SecurityEmail({
    userId: new Types.ObjectId(userId),
    ...data,
  });
  return securityEmail.save();
};

export const getSecurityEmailsByUserId = async (userId: string): Promise<ISecurityEmail[]> => {
  return SecurityEmail.find({ userId: new Types.ObjectId(userId) })
    .sort({ createdAt: -1 });
};

export const markSecurityEmailAsRead = async (emailId: string, userId: string): Promise<ISecurityEmail | null> => {
  return SecurityEmail.findOneAndUpdate(
    { _id: new Types.ObjectId(emailId), userId: new Types.ObjectId(userId) },
    { unread: false },
    { returnDocument: 'after' }
  );
};
