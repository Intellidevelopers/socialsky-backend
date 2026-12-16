import { Types } from 'mongoose';
import { NotificationType } from './notifications.interface';

export interface CreateNotificationDto {
  recipient: Types.ObjectId;
  sender: Types.ObjectId;
  type: NotificationType;
  post?: Types.ObjectId;
  storyId?: Types.ObjectId;
  comment?: Types.ObjectId;
  reply?: Types.ObjectId;
  text?: string;
}

export interface NotificationQueryDto {
  page?: number;
  limit?: number;
  cursor?: string;
}
