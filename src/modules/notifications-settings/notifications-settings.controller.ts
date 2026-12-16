import { ValidationError } from '../../shared/errors/app-error';
import { Request, Response, NextFunction } from 'express';
import * as NotificationsSettingsService from './notifications-settings.service';
import { UpdateNotificationsSettingsSchema } from './notifications-settings.types';

export const getNotificationsSettings = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await NotificationsSettingsService.getNotificationsSettings(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const updateNotificationsSettings = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const parsed = UpdateNotificationsSettingsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('Choose one or more valid notification settings');
    const result = await NotificationsSettingsService.updateNotificationsSettings(userId, parsed.data);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};
