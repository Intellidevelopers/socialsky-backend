import { Document, Types } from 'mongoose';

// ── Visibility ─────────────────────────────────────────────────────────────────
export type Visibility = 'public' | 'friends' | 'private';

// ── Media ──────────────────────────────────────────────────────────────────────
export type MediaType = 'image' | 'video' | 'text';

export interface IMedia {
  url: string;
  thumbnail?: string;
  duration?: number;
}

// ── Reply ──────────────────────────────────────────────────────────────────────
export interface IReply extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  text: string;
  likes: Types.ObjectId[];
  mentionedUser: Types.ObjectId | null;
  replyId: Types.ObjectId | null;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// ── Comment ────────────────────────────────────────────────────────────────────
export interface IComment extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  text: string;
  likes: Types.ObjectId[];
  replies: IReply[];
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// ── Post ───────────────────────────────────────────────────────────────────────
export interface IPost extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;

  // Content
  text: string;

  // Media
  mediaType: MediaType;
  mediaUrl: string | null;
  mediaThumbnail: string | null;
  mediaDuration: number | null; // seconds
  media: IMedia[];

  // Reel flag — true only when mediaType === 'video' and duration <= 300s
  isReel: boolean;

  // Visibility
  visibility: Visibility;

  // Settings
  allowComments: boolean;

  // Engagement
  likes: Types.ObjectId[];
  bookmarks: Types.ObjectId[];
  views: number;
  viewedBy: Types.ObjectId[];
  comments: IComment[];

  // Soft delete
  isDeleted: boolean;

  // Timestamps
  createdAt: Date;
  updatedAt: Date;

  // Virtuals
  likesCount: number;
  commentsCount: number;
}

// ── Populated variants (used in responses) ─────────────────────────────────────
export interface IPopulatedUser {
  _id: Types.ObjectId;
  username: string;
  fullName: string;
  profilePhoto: string | null;
}

export interface IPopulatedReply {
  _id: Types.ObjectId;
  user: IPopulatedUser;
  text: string;
  likes: Types.ObjectId[];
  likesCount: number;
  isLiked: boolean;
  mentionedUser: IPopulatedUser | null;
  replyId: Types.ObjectId | null;
  createdAt: Date;
}

export interface IPopulatedComment {
  _id: Types.ObjectId;
  user: IPopulatedUser;
  text: string;
  likes: Types.ObjectId[];
  likesCount: number;
  isLiked: boolean;
  repliesCount: number;
  replies: IPopulatedReply[];
  createdAt: Date;
}

export interface IPopulatedPost {
  _id: Types.ObjectId;
  user: IPopulatedUser;
  text: string;
  mediaType: MediaType;
  mediaUrl: string | null;
  mediaThumbnail: string | null;
  mediaDuration: number | null;
  media: IMedia[];
  isReel: boolean;
  visibility: Visibility;
  allowComments: boolean;
  isCommentAllowed: boolean;
  likesCount: number;
  commentsCount: number;
  viewsCount: number;
  isLiked: boolean;
  isBookmarked: boolean;
  createdAt: Date;
  updatedAt: Date;
}