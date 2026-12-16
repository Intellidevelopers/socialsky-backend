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

export interface IMediaPlaybackContract {
  type: MediaType;
  processingStatus: MediaProcessingStatus;
  playbackUrl: string | null;
  sourceUrl: string | null;
  thumbnailUrl: string | null;
  previewUrl: string | null;
  durationSeconds: number | null;
  variants: IMediaVariant[];
  thumbnails: IMediaThumbnails;
  originalUrl: string | null;
  storageKey: string | null;
  playbackKey: string | null;
  isPlayable: boolean;
}

// ── In-Content Text Overlays (TikTok-Style) ───────────────────────────────────
export interface ITextOverlay {
  text: string;
  startTime?: number;      // Seconds in video (0 for images/text posts)
  endTime?: number;        // Seconds in video
  x: number;               // Normalized 0.0 - 1.0
  y: number;               // Normalized 0.0 - 1.0
  font?: string;           // e.g. 'default', 'serif', 'sans', 'comic', 'neon'
  fontSize?: number;       // e.g. 24, 32, 48
  fontWeight?: string;     // e.g. 'normal', 'bold'
  color?: string;          // Hex color e.g. '#FFFFFF'
  background?: string | null; // e.g. '#000000AA' or null
  alignment?: 'left' | 'center' | 'right';
  rotation?: number;       // In degrees
  animation?: string;      // e.g. 'fade', 'typewriter', 'bounce'
}

// ── Audio Settings (Mixing original video sound + selected track) ─────────────
export interface IAudioSettings {
  originalAudioVolume?: number; // 0.0 - 1.0 (default 1.0)
  soundVolume?: number;         // 0.0 - 1.0 (default 1.0)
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
  submissionKey?: string;
  submissionHash?: string;
  processingDeadlineAt?: Date;
  manualRetryAt?: Date;
  publicationNotifiedAt?: Date;
  _id: Types.ObjectId;
  user: Types.ObjectId;

  // Content
  text: string;
  searchText?: string;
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
  mediaRetryCount?: number;
  storageKey: string | null;
  playbackKey: string | null;
  mediaVariants: IMediaVariant[];
  thumbnails: IMediaThumbnails;
  media: IMedia[];
  previewUrl: string | null;

  // Reel flag — default true for all newly published Home content
  isReel: boolean;

  // Sound / Audio Track
  sound?: Types.ObjectId | null;
  videoEdit?: import('./video-edit').VideoEdit;
  audioSettings?: IAudioSettings;

  // In-Content Text Overlays & Visual Templates
  textOverlays?: ITextOverlay[];
  textTemplateId?: string | null;
  textStyle?: Record<string, unknown> | null;

  // Visibility
  visibility: Visibility;

  // Settings
  allowComments: boolean;
  background: string | null;

  // Engagement
  likes: Types.ObjectId[];
  bookmarks: Types.ObjectId[];
  reposts: Types.ObjectId[];
  notInterestedBy: Types.ObjectId[];
  views: number;
  totalWatchTimeSeconds?: number;
  completedViews?: number;
  sharesCount?: number;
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
  nextReplyCursor?: number | null;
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
  mediaAsset: IMediaPlaybackContract;
  thumbnails: IMediaThumbnails;
  media: IMedia[];
  previewUrl: string | null;
  isReel: boolean;
  sound?: any | null;
  audioSettings?: IAudioSettings;
  textOverlays?: ITextOverlay[];
  textTemplateId?: string | null;
  textStyle?: Record<string, unknown> | null;
  visibility: Visibility;
  allowComments: boolean;
  isCommentAllowed: boolean;
  background: string | null;
  likesCount: number;
  commentsCount: number;
  bookmarksCount: number;
  viewsCount: number;
  sharesCount?: number;
  totalWatchTimeSeconds?: number;
  completedViews?: number;
  isLiked: boolean;
  isBookmarked: boolean;
  isReposted: boolean;
  repostsCount: number;
  thumbnail: string | null;
  createdAt: Date;
  updatedAt: Date;
}
