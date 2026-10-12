import { Types } from 'mongoose';
import { Notification } from './notifications.schema';
import { INotification } from './notifications.interface';
import { CreateNotificationDto, NotificationQueryDto } from './notifications.types';
import {
  buildDescendingKeysetFilter,
  decodeKeysetCursor,
  encodeKeysetCursor,
} from '../../shared/pagination/keyset-cursor';

const USER_SELECT = '_id username fullName profilePhoto';
const POST_SELECT = '_id text mediaUrl mediaType mediaThumbnail background';

export class NotificationRepository {
  async create(data: CreateNotificationDto): Promise<INotification> {
    const notification = new Notification(data);
    await notification.save();
    
    const populated = await Notification.findById(notification._id)
      .populate('sender', USER_SELECT)
      .populate('post', POST_SELECT)
      .lean();
      
    return populated as unknown as INotification;
  }

  async findOne(filter: any): Promise<INotification | null> {
    return Notification.findOne(filter).lean();
  }

  async findByRecipient(
    recipientId: Types.ObjectId,
    query: NotificationQueryDto
  ): Promise<{
    notifications: INotification[];
    total: number | null;
    pageInfo: { limit: number; nextCursor: string | null; hasNextPage: boolean; hasPrevPage: boolean };
  }> {
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 50);
    const cursor = decodeKeysetCursor(query.cursor);
    const filter = {
      recipient: recipientId,
      ...buildDescendingKeysetFilter('createdAt', cursor),
    };

    const [rows, total] = await Promise.all([
      Notification.find(filter)
        .populate('sender', USER_SELECT)
        .populate('post', POST_SELECT)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean(),
      cursor ? Promise.resolve(null) : Notification.countDocuments({ recipient: recipientId }),
    ]);

    const hasNextPage = rows.length > limit;
    const notifications = rows.slice(0, limit);
    const nextCursor = hasNextPage && notifications.length > 0
      ? encodeKeysetCursor(notifications[notifications.length - 1], 'createdAt')
      : null;

    return {
      notifications: notifications as INotification[],
      total,
      pageInfo: {
        limit,
        nextCursor,
        hasNextPage,
        hasPrevPage: !!cursor,
      },
    };
  }

  async markAsRead(notificationId: Types.ObjectId, recipientId: Types.ObjectId): Promise<boolean> {
    const result = await Notification.updateOne(
      { _id: notificationId, recipient: recipientId },
      { $set: { isRead: true } }
    );
    return result.modifiedCount > 0;
  }

  async markAllAsRead(recipientId: Types.ObjectId): Promise<number> {
    const result = await Notification.updateMany(
      { recipient: recipientId, isRead: false },
      { $set: { isRead: true } }
    );
    return result.modifiedCount;
  }

  async delete(notificationId: Types.ObjectId, recipientId: Types.ObjectId): Promise<boolean> {
    const result = await Notification.deleteOne({ _id: notificationId, recipient: recipientId });
    return result.deletedCount > 0;
  }
  
  async findUnreadCount(recipientId: Types.ObjectId): Promise<number> {
    return Notification.countDocuments({ recipient: recipientId, isRead: false });
  }
}

export const notificationRepository = new NotificationRepository();
