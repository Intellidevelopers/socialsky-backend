import { Types } from 'mongoose';
import { Notification } from './notifications.schema';
import { INotification } from './notifications.interface';
import { CreateNotificationDto, NotificationQueryDto } from './notifications.types';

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
  ): Promise<{ notifications: INotification[]; total: number }> {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const [notifications, total] = await Promise.all([
      Notification.find({ recipient: recipientId })
        .populate('sender', USER_SELECT)
        .populate('post', POST_SELECT)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Notification.countDocuments({ recipient: recipientId }),
    ]);

    return { notifications: notifications as INotification[], total };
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
