import * as NotificationsSettingsRepository from './notifications-settings.repository';
import { UpdateNotificationsSettingsDTO } from './notifications-settings.types';

export const getNotificationsSettings = async (userId: string) => {
  const settings = await NotificationsSettingsRepository.getNotificationsSettings(userId);
  if (!settings) {
    throw new Error('User not found');
  }
  return { settings };
};

export const updateNotificationsSettings = async (
  userId: string, 
  settings: UpdateNotificationsSettingsDTO
) => {
  const updatedSettings = await NotificationsSettingsRepository.updateNotificationsSettings(
    userId, 
    settings
  );
  if (!updatedSettings) {
    throw new Error('User not found');
  }
  return { settings: updatedSettings };
};
