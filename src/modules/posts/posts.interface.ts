import { Document, Types } from 'mongoose';

// ── Visibility ─────────────────────────────────────────────────────────────────
export type Visibility = 'public' | 'friends' | 'private';

// ── Media ──────────────────────────────────────────────────────────────────────
export type MediaType = 'image' | 'video' | 'text';

export interface IMedia {
  url: string;
  thumbnail?: string;
  duration?: number;
  playbackUrl?: string | null;
  storageKey?: string | null;
  playbackKey?: string | null;
  processingStatus?: MediaProcessingStatus;
  variants?: IMediaVariant[];
  thumbnails?: IMediaThumbnails;
  previewUrl?: string | null;
  originalUrl?: string; // Preserve original MP4 URL
}

export type MediaProcessingStatus = 'none' | 'queued' | 'processing' | 'ready' | 'failed';

export interface IMediaVariant {
  resolution: string;
  bandwidth: number;
  url: string;
}

export interface IMediaThumbnails {
  small?: string;
  medium?: string;
  large?: string;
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
  hashtags: string[];
  mentions: Types.ObjectId[];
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
  hashtags: string[];
  mentions: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

// ── Post ───────────────────────────────────────────────────────────────────────
export interface IPost extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;

  // Content
  text: string;
  hashtags: string[];
  mentions: Types.ObjectId[];

  // Media
  mediaType: MediaType;
  mediaUrl: string | null;
  originalMediaUrl: string | null; // Preserve original MP4 URL
  playbackUrl: string | null;
  mediaThumbnail: string | null;
  mediaDuration: number | null; // seconds
  mediaProcessingStatus: MediaProcessingStatus;
  storageKey: string | null;
  playbackKey: string | null;
  mediaVariants: IMediaVariant[];
  thumbnails: IMediaThumbnails;
  media: IMedia[];
  previewUrl: string | null;

  // Reel flag — true only when mediaType === 'video' and duration <= 300s
  isReel: boolean;

  // Visibility
  visibility: Visibility;

  // Settings
  allowComments: boolean;
  background: string | null;

  // Engagement
  likes: Types.ObjectId[];
  bookmarks: Types.ObjectId[];
  notInterestedBy: Types.ObjectId[];
  views: number;
  viewedBy: Array<{
    userId: Types.ObjectId;
    viewedAt: Date;
  }>;
  comments: IComment[];

  // Soft delete
  isDeleted: boolean;

  // Timestamps
  createdAt: Date;
  updatedAt: Date;

  // Virtuals
  likesCount: number;
  commentsCount: number;
  thumbnail: string | null;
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
  originalMediaUrl: string | null;
  playbackUrl: string | null;
  mediaThumbnail: string | null;
  mediaDuration: number | null;
  mediaProcessingStatus: MediaProcessingStatus;
  mediaVariants: IMediaVariant[];
  thumbnails: IMediaThumbnails;
  media: IMedia[];
  previewUrl: string | null;
  isReel: boolean;
  visibility: Visibility;
  allowComments: boolean;
  isCommentAllowed: boolean;
  background: string | null;
  likesCount: number;
  commentsCount: number;
  viewsCount: number;
  isLiked: boolean;
  isBookmarked: boolean;
  thumbnail: string | null;
  createdAt: Date;
  updatedAt: Date;
}
