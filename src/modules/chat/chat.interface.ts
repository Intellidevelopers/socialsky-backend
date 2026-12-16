import { Document, Types } from 'mongoose';

export interface IMessageReaction {
  emoji: string;
  users: Types.ObjectId[];
}

export interface IMessage extends Document {
  _id: Types.ObjectId;
  chat: Types.ObjectId;
  sender: Types.ObjectId;
  text?: string;
  media?: {
    url: string;
    mediaType: 'image' | 'video';
    thumbnail?: string;
    duration?: number;
  }[];
  replyTo?: Types.ObjectId;
  forwardFrom?: {
    user: Types.ObjectId;
    message: Types.ObjectId;
  };
  reactions: IMessageReaction[];
  isDeleted: boolean;
  deletedFor: Types.ObjectId[];
  isEdited: boolean;
  readBy: Types.ObjectId[];
  seenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  tempId?: string;
  metadata?: {
    shareType: 'post' | 'reel' | 'profile' | 'story';
    shareTargetId: string;
    storyAction?: 'reply' | 'like';
    storyPreviewUrl?: string;
  };
}

export interface IChat extends Document {
  _id: Types.ObjectId;
  participants: Types.ObjectId[];
  pairKey?: string;
  requestState?: 'pending' | 'declined' | 'accepted';
  requestRecipient?: Types.ObjectId;
  requestNote?: string;
  lastMessage?: Types.ObjectId;
  isDeleted: boolean;
  deletedFor: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IPopulatedUser {
  _id: Types.ObjectId;
  username: string;
  fullName: string;
  profilePhoto: string | null;
}

export interface IPopulatedMessageReaction {
  emoji: string;
  count: number;
  hasReacted: boolean;
}

export interface IPopulatedMessage {
  _id: Types.ObjectId;
  chat: Types.ObjectId;
  sender: IPopulatedUser;
  text?: string;
  media?: {
    url: string;
    mediaType: 'image' | 'video';
    thumbnail?: string;
    duration?: number;
  }[];
  replyTo?: IPopulatedMessage | null;
  forwardFrom?: {
    user: IPopulatedUser;
    message: Types.ObjectId;
  };
  reactions: IPopulatedMessageReaction[];
  isDeleted: boolean;
  readBy: Types.ObjectId[];
  seenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  tempId?: string;
  metadata?: {
    shareType: 'post' | 'reel' | 'profile' | 'story';
    shareTargetId: string;
    storyAction?: 'reply' | 'like';
    storyPreviewUrl?: string;
  };
}

export interface IPopulatedChat {
  _id: Types.ObjectId;
  participants: IPopulatedUser[];
  lastMessage?: IPopulatedMessage;
  unreadCount: number;
  createdAt: Date;
  updatedAt: Date;
}
