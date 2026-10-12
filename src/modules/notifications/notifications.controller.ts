import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { notificationService } from './notifications.service';
import { NotificationQueryDto } from './notifications.types';

export class NotificationController {
  async getNotifications(req: Request, res: Response) {
    try {
      const userId = new Types.ObjectId((req as any).user.id);
      const query: NotificationQueryDto = {
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
        cursor: req.query.cursor ? String(req.query.cursor) : undefined,
      };

      const result = await notificationService.getNotifications(userId, query);

      return res.status(200).json({
        status: 'success',
        ...result,
      });
    } catch (error: any) {
      return res.status(500).json({
        status: 'error',
        message: error.message,
      });
    }
  }

  async markAsRead(req: Request, res: Response) {
    try {
      const userId = new Types.ObjectId((req as any).user.id);
      const { id } = req.params;

      await notificationService.markAsRead(id as string, userId);

      return res.status(200).json({
        status: 'success',
        message: 'Notification marked as read',
      });
    } catch (error: any) {
      return res.status(500).json({
        status: 'error',
        message: error.message,
      });
    }
  }

  async markAllAsRead(req: Request, res: Response) {
    try {
      const userId = new Types.ObjectId((req as any).user.id);

      const count = await notificationService.markAllAsRead(userId);

      return res.status(200).json({
        status: 'success',
        message: `${count} notifications marked as read`,
      });
    } catch (error: any) {
      return res.status(500).json({
        status: 'error',
        message: error.message,
      });
    }
  }

  async getUnreadCount(req: Request, res: Response) {
    try {
      const userId = new Types.ObjectId((req as any).user.id);
      const count = await notificationService.getUnreadCount(userId);

      return res.status(200).json({
        status: 'success',
        data: { unreadCount: count },
      });
    } catch (error: any) {
      return res.status(500).json({
        status: 'error',
        message: error.message,
      });
    }
  }
}

export const notificationController = new NotificationController();
