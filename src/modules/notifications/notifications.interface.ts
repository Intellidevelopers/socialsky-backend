import { Document, Types } from 'mongoose';

export type NotificationType = 
  | 'follow' 
  | 'like_post' 
  | 'like_comment' 
  | 'like_reply'
  | 'comment' 
  | 'reply' 
  | 'bookmark' 
  | 'mention'
  | 'mention_post'
  | 'mention_reel'
  | 'mention_story'
  | 'mention_comment'
  | 'new_post'
  | 'new_reel'
  | 'live_started'
  | 'profile_view'
  | 'family_pairing';

export interface INotification extends Document {
  recipient: Types.ObjectId;   // User who receives the notification
  sender: Types.ObjectId;      // User who triggered the notification
  type: NotificationType;
  post?: Types.ObjectId;       // Optional: associated post
  comment?: Types.ObjectId;    // Optional: associated comment
  reply?: Types.ObjectId;      // Optional: associated reply
  text?: string;               // Optional: preview text (e.g. comment content)
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
}
