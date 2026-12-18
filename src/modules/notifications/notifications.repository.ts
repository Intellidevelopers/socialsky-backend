import { visibleAuthorIds, visiblePostIds } from '../../shared/services/audience.service';
import { Types } from 'mongoose';
import { Notification } from './notifications.schema';
import { INotification } from './notifications.interface';
import { CreateNotificationDto, NotificationQueryDto } from './notifications.types';
import { guardianNoticeAllowed } from '../family-settings/guardian-access';
import {
  buildDescendingKeysetFilter,
  decodeKeysetCursor,
  encodeKeysetCursor,
} from '../../shared/pagination/keyset-cursor';

const USER_SELECT = '_id username fullName profilePhoto';
const POST_SELECT = '_id text mediaUrl playbackUrl mediaType mediaThumbnail background';
const postPreview = (post: any) => post && ({
  _id: post._id, text: post.text, mediaUrl: post.playbackUrl || post.mediaUrl,
  mediaType: post.mediaType, mediaThumbnail: post.mediaThumbnail, background: post.background,
});

export class NotificationRepository {
  async create(data: CreateNotificationDto): Promise<INotification> {
    const notification = new Notification(data);
    await notification.save();
    
    const populated = await Notification.findById(notification._id)
      .populate('sender', USER_SELECT)
      .populate({ path: 'post', select: POST_SELECT, transform: postPreview })
      .lean();
      
    return populated as unknown as INotification;
  }

  async forDelivery(id: Types.ObjectId, recipient: Types.ObjectId) {
    const row = await Notification.findOne({ _id: id, recipient }).lean();
    if (!row) return null;
    const post = row.post;
    const [senders, posts] = await Promise.all([
      visibleAuthorIds(String(recipient), [String(row.sender)]),
      visiblePostIds(String(recipient), post ? [String(post)] : []),
    ]);
    const senderAllowed = row.type === 'family_pairing' ? await guardianNoticeAllowed(String(recipient), String(row.sender)) : senders.has(String(row.sender));
    if (!senderAllowed || (post && !posts.has(String(post)))) return null;
    await Notification.populate(row, [
      { path: 'sender', select: USER_SELECT, options: { lean: true } },
      { path: 'post', select: POST_SELECT, transform: postPreview, options: { lean: true } },
    ]);
    return row.sender && (!post || row.post) ? row : null;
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

    const rows = await Notification.find(filter)
        .populate('sender', USER_SELECT)
        // Retain a missing reference for the visibility check. Otherwise an
        // alert for a removed post would look like a post-free follow.
        .populate({ path: 'post', select: POST_SELECT, transform: (post, id) => post ? postPreview(post) : id })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean();

    const hasNextPage = rows.length > limit;
    const notifications = rows.slice(0, limit);
    const nextCursor = hasNextPage && notifications.length > 0
      ? encodeKeysetCursor(notifications[notifications.length - 1], 'createdAt')
      : null;

    return {
      notifications: notifications as INotification[],
      total: null,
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
    // Count only deliverable rows. Keep each projection and policy lookup bounded.
    let count = 0;
    const cursor = Notification.find({ recipient: recipientId, isRead: false })
      .select('sender post').lean().cursor();
    await cursor.eachAsync(async rows => {
      const [senders, posts] = await Promise.all([
        visibleAuthorIds(String(recipientId), rows.map(row => String(row.sender))),
        visiblePostIds(String(recipientId), rows.map(row => String(row.post))),
      ]);
      count += rows.filter(row => senders.has(String(row.sender)) && (!row.post || posts.has(String(row.post)))).length;
    }, { batchSize: 100 });
    return count;
  }
}

export const notificationRepository = new NotificationRepository();
