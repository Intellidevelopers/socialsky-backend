import { Document, Types } from 'mongoose';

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
  likes: Types.ObjectId[];
  isDeleted: boolean;
  deletedFor: Types.ObjectId[];
  isEdited: boolean;
  readBy: Types.ObjectId[];
  seenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  tempId?: string;
}

export interface IChat extends Document {
  _id: Types.ObjectId;
  participants: Types.ObjectId[];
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
  likes: Types.ObjectId[];
  likesCount: number;
  isLiked: boolean;
  isDeleted: boolean;
  readBy: Types.ObjectId[];
  seenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  tempId?: string;
}

export interface IPopulatedChat {
  _id: Types.ObjectId;
  participants: IPopulatedUser[];
  lastMessage?: IPopulatedMessage;
  unreadCount: number;
  createdAt: Date;
  updatedAt: Date;
}
