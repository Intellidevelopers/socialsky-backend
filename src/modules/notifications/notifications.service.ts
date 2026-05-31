import { Types } from 'mongoose';
import { notificationRepository } from './notifications.repository';
import { CreateNotificationDto, NotificationQueryDto } from './notifications.types';
import { io } from '../../config/socket';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import * as authRepository from '../auth/auth.repository';
import logger from '../../shared/logger';

export class NotificationService {
  /**
   * Create a notification, send real-time socket event, and send push notification
   */
  async createNotification(dto: CreateNotificationDto) {
    try {
      // 1. Save to DB
      const notification = await notificationRepository.create(dto);

      // 2. Real-time notification via Socket.io
      if (io) {
        // We emit to a room named by the recipient's user ID
        io.to(dto.recipient.toString()).emit('notification', notification);
        logger.info(`[Socket] Sent notification to user: ${dto.recipient}`);
      }

      // 3. Push notification
      const recipient = await authRepository.findUserById(dto.recipient.toString());
      if (recipient?.pushToken) {
        const title = 'SocialSky';
        let body = '';
        
        const sender = notification.sender as any;
        const senderName = sender?.fullName || sender?.username || 'Someone';

        switch (dto.type) {
          case 'follow':
            body = `${senderName} started following you`;
            break;
          case 'like_post':
            body = `${senderName} liked your post`;
            break;
          case 'like_comment':
            body = `${senderName} liked your comment`;
            break;
          case 'like_reply':
            body = `${senderName} liked your reply`;
            break;
          case 'comment':
            body = `${senderName} commented: "${dto.text || ''}"`;
            break;
          case 'reply':
            body = `${senderName} replied to your comment: "${dto.text || ''}"`;
            break;
          case 'bookmark':
            body = `${senderName} bookmarked your post`;
            break;
          case 'mention':
            body = `${senderName} mentioned you in a comment`;
            break;
          default:
            body = 'You have a new notification';
        }

        await sendPushNotification(recipient.pushToken, title, body, {
          type: dto.type,
          postId: dto.post?.toString(),
          notificationId: notification._id.toString(),
        });
      }

      return notification;
    } catch (error: any) {
      logger.error('Error creating notification:', error);
      // We don't want to fail the main action (like following) if notification fails
    }
  }

  async getNotifications(recipientId: Types.ObjectId, query: NotificationQueryDto) {
    const { notifications, total } = await notificationRepository.findByRecipient(recipientId, query);
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;

    return {
      data: notifications,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 0,
        hasNextPage: page < (Math.ceil(total / limit) || 0),
        hasPrevPage: page > 1,
      },
    };
  }

  async markAsRead(notificationId: string, recipientId: Types.ObjectId) {
    return notificationRepository.markAsRead(new Types.ObjectId(notificationId), recipientId);
  }

  async markAllAsRead(recipientId: Types.ObjectId) {
    return notificationRepository.markAllAsRead(recipientId);
  }
  
  async getUnreadCount(recipientId: Types.ObjectId) {
    return notificationRepository.findUnreadCount(recipientId);
  }
}

export const notificationService = new NotificationService();
