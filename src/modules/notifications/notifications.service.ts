import { Types } from 'mongoose';
import { notificationRepository } from './notifications.repository';
import { CreateNotificationDto, NotificationQueryDto } from './notifications.types';
import { io } from '../../config/socket';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import { queueService } from '../../shared/queues/queue.service';
import * as authRepository from '../auth/auth.repository';
import logger from '../../shared/logger';

export class NotificationService {
  /**
   * Create a notification, send real-time socket event, and send push notification
   */
  async createNotification(dto: CreateNotificationDto) {
    try {
      // Prevent duplicate notifications within a short timeframe (e.g., 1 minute)
      const duplicateCheckTypes = ['like_post', 'like_comment', 'like_reply', 'follow', 'bookmark'];
      if (duplicateCheckTypes.includes(dto.type)) {
        const oneMinuteAgo = new Date(Date.now() - 60000);
        const existing = await notificationRepository.findOne({
          recipient: (dto.recipient as any)._id || dto.recipient,
          sender: (dto.sender as any)._id || dto.sender,
          type: dto.type,
          post: dto.post ? (dto.post as any)._id || dto.post : undefined,
          createdAt: { $gte: oneMinuteAgo }
        });
        if (existing) return existing;
      }

      // Ensure IDs are used for database storage, not populated objects
      const notificationData = {
        ...dto,
        recipient: (dto.recipient as any)._id || dto.recipient,
        sender: (dto.sender as any)._id || dto.sender,
        post: dto.post ? (dto.post as any)._id || dto.post : undefined,
      };

      // 1. Save to DB
      const notification = await notificationRepository.create(notificationData as CreateNotificationDto);

      // 2. Real-time notification via Socket.io
      if (io) {
        // We emit to a room named by the recipient's user ID
        const recipientId = notificationData.recipient.toString();
        io.to(recipientId).emit('notification', notification);
        logger.info(`[Socket] Sent notification to user: ${recipientId}`);
      }

      // 3. Push notification
      const recipientIdStr = notificationData.recipient.toString();
      const recipient = await authRepository.findUserById(recipientIdStr);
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
          case 'mention_post':
            body = `${senderName} mentioned you in a post`;
            break;
          case 'mention_reel':
            body = `${senderName} mentioned you in a reel`;
            break;
          case 'mention_story':
            body = `${senderName} mentioned you in a story`;
            break;
          case 'mention_comment':
            body = `${senderName} mentioned you in a comment`;
            break;
          case 'new_post':
            body = `${senderName} just shared a new post. Check it out!`;
            break;
          case 'new_reel':
            body = `New Reel from ${senderName}! Watch it now.`;
            break;
          case 'live_started':
            body = `${senderName} is live now${dto.text ? `: ${dto.text}` : ''}`;
            break;
          case 'profile_view':
            body = `${senderName} viewed your profile`;
            break;
          default:
            body = 'You have a new notification';
        }

        const pushPayload = {
          pushTokens: [recipient.pushToken],
          title,
          body,
          data: {
            type: dto.type,
            postId: dto.post?.toString(),
            notificationId: (notification as any)._id?.toString() || notification.toString(),
          },
        };

        // Decouple external push delivery to background worker (non-blocking)
        queueService.enqueuePushNotification(pushPayload).catch((queueErr) => {
          logger.warn('[NotificationService] Failed to enqueue push, sending directly:', queueErr);
          sendPushNotification(recipient.pushToken!, title, body, pushPayload.data).catch((directErr) =>
            logger.error('[NotificationService] Direct push fallback failed:', directErr)
          );
        });
      }

      return notification;
    } catch (error: any) {
      logger.error('Error creating notification:', error);
      // We don't want to fail the main action (like following) if notification fails
    }
  }

  async getNotifications(recipientId: Types.ObjectId, query: NotificationQueryDto) {
    const { notifications, total, pageInfo } = await notificationRepository.findByRecipient(recipientId, query);
    const page = Number(query.page) || 1;
    const totalForCompatibility = total ?? notifications.length + (pageInfo.hasNextPage ? 1 : 0);

    return {
      data: notifications,
      pagination: {
        page,
        limit: pageInfo.limit,
        total: totalForCompatibility,
        totalPages: total === null ? (pageInfo.hasNextPage ? page + 1 : page) : Math.ceil(total / pageInfo.limit) || 0,
        hasNextPage: pageInfo.hasNextPage,
        hasPrevPage: pageInfo.hasPrevPage || page > 1,
        cursor: query.cursor || null,
        nextCursor: pageInfo.nextCursor,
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
