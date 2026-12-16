import { buildMediaContract } from '../../modules/posts/media-contract';
import type { IMedia } from '../../modules/posts/posts.interface';
import { isVideoReadyForPlayback } from '../../modules/posts/video-readiness';

const variants = (rows: any[]) => (rows || []).map(({ url, resolution, bandwidth }) => ({ url, resolution, bandwidth }));
const thumbnails = (row: any) => ({ small: row?.small, medium: row?.medium, large: row?.large });

export function publicMedia(post: any): IMedia[] {
  if (!isVideoReadyForPlayback(post)) return [];
  return (post.media || []).flatMap((item: any, index: number) => {
    if (!item || ['queued', 'processing', 'failed'].includes(item.processingStatus)) return [];
    const playbackUrl = item.playbackUrl || (index === 0 && post.playbackUrl) || null;
    const url = playbackUrl || item.url;
    if (!url) return [];
    return [{
      url, playbackUrl, thumbnail: item.thumbnail, duration: item.duration,
      thumbnails: thumbnails(item.thumbnails), variants: variants(item.variants),
      processingStatus: item.processingStatus, previewUrl: item.previewUrl,
    }];
  });
}

export const publicPerson = (user: any) => user && typeof user === 'object' && user._id
  ? { _id: user._id, fullName: user.fullName, username: user.username, profilePhoto: user.profilePhoto }
  : user;

// Shared allowlist for ranked, related, search and history surfaces. Handles
// both Mongo results and already-formatted pages loaded from a feed cache.
export function publicPost(post: any, viewerId?: string): any {
  const media = publicMedia(post);
  const mediaAsset = buildMediaContract(post);
  const video = post.mediaType === 'video';
  const url = video ? mediaAsset.playbackUrl : mediaAsset.sourceUrl;
  const interacted = (rows: any[], flag: boolean) => Array.isArray(rows)
    ? !!viewerId && rows.some(row => String(row?._id ?? row) === viewerId)
    : !!flag;
  const views = post.views ?? post.viewsCount ?? 0;
  return {
    _id: post._id, user: publicPerson(post.user), text: post.text, hashtags: post.hashtags,
    mediaType: post.mediaType, mediaUrl: url, playbackUrl: mediaAsset.playbackUrl,
    mediaThumbnail: post.mediaThumbnail, mediaDuration: mediaAsset.durationSeconds,
    mediaProcessingStatus: mediaAsset.processingStatus, mediaVariants: variants(mediaAsset.variants),
    mediaAsset: { ...mediaAsset, variants: variants(mediaAsset.variants), sourceUrl: url },
    media, thumbnail: mediaAsset.thumbnailUrl, thumbnails: mediaAsset.thumbnails, previewUrl: mediaAsset.previewUrl,
    isReel: post.isReel !== false, sound: post.sound, audioSettings: post.audioSettings, textOverlays: post.textOverlays,
    textTemplateId: post.textTemplateId, textStyle: post.textStyle, background: post.background,
    visibility: post.visibility, allowComments: post.allowComments ?? true, isCommentAllowed: post.allowComments ?? true,
    likesCount: post.likes?.length ?? post.likesCount ?? 0, bookmarksCount: post.bookmarks?.length ?? post.bookmarksCount ?? 0,
    commentsCount: post.comments?.filter((row: any) => !row.isDeleted).length ?? post.commentsCount ?? 0,
    repostsCount: post.reposts?.length ?? post.repostsCount ?? 0, sharesCount: post.sharesCount ?? 0,
    views, viewsCount: views, isLiked: interacted(post.likes, post.isLiked),
    isBookmarked: interacted(post.bookmarks, post.isBookmarked), isReposted: interacted(post.reposts, post.isReposted),
    createdAt: post.createdAt, updatedAt: post.updatedAt,
  };
}
