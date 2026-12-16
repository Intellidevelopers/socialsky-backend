import { User } from '../auth/auth.schema';
import { INotificationsSettings } from '../auth/auth.interface';
import { UpdateNotificationsSettingsDTO } from './notifications-settings.types';

export const getNotificationsSettings = async (userId: string): Promise<INotificationsSettings | null> => {
  const user = await User.findById(userId, 'notifications');
  return user?.notifications || null;
};

export const updateNotificationsSettings = async (
  userId: string, 
  settings: UpdateNotificationsSettingsDTO
): Promise<INotificationsSettings | null> => {
  const updateData: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === 'boolean') updateData[`notifications.${key}`] = value;
  }
  
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: updateData },
    { returnDocument: 'after', projection: { notifications: 1 }, runValidators: true }
  );
  
  return user?.notifications || null;
};
