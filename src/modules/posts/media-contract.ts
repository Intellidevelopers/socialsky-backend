import {
  IMedia,
  IMediaThumbnails,
  IMediaVariant,
  MediaProcessingStatus,
  MediaType,
} from './posts.interface';
import { isVideoReadyForPlayback } from './video-readiness';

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

const normalizeThumbnails = (input: any): IMediaThumbnails => ({
  small: input?.small || undefined,
  medium: input?.medium || undefined,
  large: input?.large || undefined,
});

const firstMedia = (post: any): IMedia | undefined => (
  Array.isArray(post?.media) && post.media.length > 0 ? post.media[0] : undefined
);

export const buildMediaContract = (post: any): IMediaPlaybackContract => {
  const media = firstMedia(post);
  const type = (post?.mediaType || 'text') as MediaType;
  const processingStatus = (
    post?.mediaProcessingStatus ||
    media?.processingStatus ||
    (type === 'video' ? 'queued' : 'none')
  ) as MediaProcessingStatus;

  const pending = type === 'video' && !isVideoReadyForPlayback(post);
  const sourceUrl = pending ? null : (type === 'video' && post?.playbackUrl) || post?.mediaUrl || media?.url || null;
  const playbackUrl = pending ? null : post?.playbackUrl || media?.playbackUrl || (type === 'video' ? sourceUrl : null);
  const thumbnails = normalizeThumbnails(
    Object.keys(post?.thumbnails || {}).length > 0 ? post.thumbnails : media?.thumbnails
  );
  const thumbnailUrl =
    post?.mediaThumbnail ||
    thumbnails.medium ||
    thumbnails.large ||
    media?.thumbnail ||
    post?.previewUrl ||
    (type === 'image' ? sourceUrl : null);
  const variants = Array.isArray(post?.mediaVariants) && post.mediaVariants.length > 0
    ? post.mediaVariants
    : (Array.isArray(media?.variants) ? media.variants : []);
  const durationSeconds =
    typeof post?.mediaDuration === 'number'
      ? post.mediaDuration
      : typeof media?.duration === 'number'
        ? media.duration
        : null;

  return {
    type,
    processingStatus,
    playbackUrl,
    sourceUrl,
    thumbnailUrl,
    previewUrl: post?.previewUrl || media?.previewUrl || null,
    durationSeconds,
    variants,
    thumbnails,
    originalUrl: null,
    storageKey: null,
    playbackKey: null,
    isPlayable: type === 'video'
      ? isVideoReadyForPlayback(post) && Boolean(playbackUrl)
      : Boolean(sourceUrl || post?.text || post?.background),
  };
};
