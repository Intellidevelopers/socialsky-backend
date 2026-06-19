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
    const validatedData = UpdateNotificationsSettingsSchema.parse(req.body);
    const result = await NotificationsSettingsService.updateNotificationsSettings(userId, validatedData);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};
