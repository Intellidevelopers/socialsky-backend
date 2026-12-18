import { visibleAuthorIds, visiblePostIds, idOf } from '../../shared/services/audience.service';
import { Types } from 'mongoose';
import { notificationRepository } from './notifications.repository';
import { CreateNotificationDto, NotificationQueryDto } from './notifications.types';
import { SocketService } from '../../shared/services/socket.service';
import { alertRecipient } from '../notifications-settings/delivery-policy';
import { queueService } from '../../shared/queues/queue.service';
import logger from '../../shared/logger';
import { guardianNoticeAllowed } from '../family-settings/guardian-access';

export class NotificationService {
  /**
   * Create a notification, send real-time socket event, and send push notification
   */
  async createNotification(dto: CreateNotificationDto) {
    try {
      const recipientId = idOf(dto.recipient);
      const senderId = idOf(dto.sender);
      if (dto.type === 'family_pairing' ? !await guardianNoticeAllowed(recipientId, senderId) : !(await visibleAuthorIds(recipientId, [senderId])).has(senderId)) return;
      if (dto.post && !(await visiblePostIds(recipientId, [idOf(dto.post)])).has(idOf(dto.post))) return;
      const recipient = await alertRecipient(recipientId, dto.type, senderId);
      if (!recipient) return;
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
      // Story IDs travel only in the audience-checked push job. Do not leave
      // an expired story reference in notification history or socket events.
      const { storyId, ...fields } = dto;
      const notificationData = {
        ...fields,
        recipient: (dto.recipient as any)._id || dto.recipient,
        sender: (dto.sender as any)._id || dto.sender,
        post: dto.post ? (dto.post as any)._id || dto.post : undefined,
      };

      // 1. Save to DB
      const notification = await notificationRepository.create(notificationData as CreateNotificationDto);

      // 2. Real-time notification via Socket.io
      SocketService.emitToUser(recipientId, 'notification', notification);

      // 3. Push notification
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
          case 'family_pairing':
            body = `${senderName} ${dto.text || 'sent a Family Pairing update.'}`;
            break;
          default:
            body = 'You have a new notification';
        }

        const pushPayload = {
          eventId: idOf(notification),
          pushTokens: [recipient.pushToken],
          title,
          body,
          data: {
            type: dto.type,
            recipientId, senderId, postId: dto.post ? idOf(dto.post) : undefined,
            storyId: storyId ? idOf(storyId) : undefined,
            notificationId: (notification as any)._id?.toString() || notification.toString(),
          },
        };

        // Decouple external push delivery to background worker (non-blocking)
        queueService.enqueuePushNotification(pushPayload).catch((queueErr) => {
          logger.error('Notification persisted but push queue unavailable', { eventId: pushPayload.eventId });
        });
      }

      return notification;
    } catch (error: any) {
      logger.error('Error creating notification:', error);
      // We don't want to fail the main action (like following) if notification fails
    }
  }

  async getNotifications(recipientId: Types.ObjectId, query: NotificationQueryDto) {
    const { notifications: rows, pageInfo } = await notificationRepository.findByRecipient(recipientId, query);
    const [senders, posts] = await Promise.all([
      visibleAuthorIds(String(recipientId), rows.map(row => idOf(row.sender))),
      visiblePostIds(String(recipientId), rows.map(row => idOf(row.post))),
    ]);
    const familyAllowed = new Set<string>();
    for (const row of rows) if (row.type === 'family_pairing' && await guardianNoticeAllowed(String(recipientId), idOf(row.sender))) familyAllowed.add(idOf(row.sender));
    const notifications = rows.filter(row => (row.type === 'family_pairing' ? familyAllowed.has(idOf(row.sender)) : senders.has(idOf(row.sender))) && (!row.post || posts.has(idOf(row.post))));
    const page = Number(query.page) || 1;
    const totalForCompatibility = notifications.length + (pageInfo.hasNextPage ? 1 : 0);

    return {
      data: notifications,
      pagination: {
        page,
        limit: pageInfo.limit,
        total: totalForCompatibility,
        totalPages: pageInfo.hasNextPage ? page + 1 : page,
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
