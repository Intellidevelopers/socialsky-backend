import { MediaType, Visibility, ITextOverlay, IAudioSettings } from './posts.interface';

// ── Create Post DTO ────────────────────────────────────────────────────────────
export interface CreatePostDto {
  videoEdit?: import('./video-edit').VideoEdit;
  text?: string;
  mediaType: MediaType;

  /**
   * isReel defaults to true for ALL content types (text, image, video).
   * Everything published enters Home discovery.
   */
  isReel?: boolean;

  // TikTok-Style Sound selection
  soundId?: string;
  audioSettings?: IAudioSettings;

  // In-Content Text Overlays & Visual Templates
  textOverlays?: ITextOverlay[];
  textTemplateId?: string;
  textStyle?: Record<string, unknown>;

  visibility?: Visibility;
  allowComments?: boolean;
  background?: string;
}

export interface CompleteSignedUploadDto extends CreatePostDto {
  storageKey: string;
  fileName: string;
  contentType: string;
  duration?: number;
  thumbnailUrl?: string;
  thumbnails?: {
    small?: string;
    medium?: string;
    large?: string;
  };
}

// ── Update Post DTO ────────────────────────────────────────────────────────────
export interface UpdatePostDto {
  text?: string;
  visibility?: Visibility;
  allowComments?: boolean;
}

// ── Create Comment DTO ─────────────────────────────────────────────────────────
export interface CreateCommentDto {
  text: string;
}

// ── Create Reply DTO ───────────────────────────────────────────────────────────
export interface CreateReplyDto {
  text: string;
  /** Optional: the userId being @mentioned */
  mentionedUserId?: string;
}

// ── Feed Query Params ──────────────────────────────────────────────────────────
export interface FeedQueryDto {
  page?: number;
  cursor?: string;
  limit?: number;
  /** If true, return only reels. Used by the ReelsScreen. */
  reelsOnly?: boolean;
  postId?: string;
}

// ── Paginated Response ─────────────────────────────────────────────────────────
export interface PaginatedResult<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}

// ── Upload result from multer/cloudinary ───────────────────────────────────────
export interface UploadedFile {
  url: string;
  publicId: string;
  resourceType: 'image' | 'video';
  /** Duration in seconds — populated for video uploads */
  duration?: number;
  /** Thumbnail URL — auto-generated for video uploads */
  thumbnailUrl?: string;
  /** Width of the media */
  width?: number;
  /** Height of the media */
  height?: number;
}

// ── Video processing result ────────────────────────────────────────────────────
export interface ProcessedVideo {
  url: string;
  thumbnailUrl: string;
  duration: number;        // final duration after trim (≤300s for reels)
  wasTrimmed: boolean;     // true if the original exceeded 300s and was cut
  publicId: string;
}
