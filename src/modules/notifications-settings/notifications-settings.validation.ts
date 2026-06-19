import { z } from 'zod';
import { UpdateNotificationsSettingsSchema } from './notifications-settings.types';

export const validateUpdateNotificationsSettings = (data: any) => {
  return UpdateNotificationsSettingsSchema.parse(data);
};
