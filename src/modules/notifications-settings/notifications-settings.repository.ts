import { User } from '../auth/auth.schema';
import { INotificationsSettings } from '../auth/auth.interface';
import { UpdateNotificationsSettingsDTO } from './notifications-settings.types';

export const getNotificationsSettings = async (userId: string): Promise<INotificationsSettings | null> => {
  const user = await User.findById(userId);
  return user?.notifications || null;
};

export const updateNotificationsSettings = async (
  userId: string, 
  settings: UpdateNotificationsSettingsDTO
): Promise<INotificationsSettings | null> => {
  const updateData: any = {};
  for (const [key, value] of Object.entries(settings)) {
    updateData[`notifications.${key}`] = value;
  }
  
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: updateData },
    { returnDocument: 'after' }
  );
  
  return user?.notifications || null;
};
