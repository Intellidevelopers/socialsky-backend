import { NotFoundError, AppError } from '../../shared/errors/app-error';
import { visibleFeedPosts } from '../../shared/services/audience.service';
import { User } from '../auth/auth.schema';
import Post from './posts.schema';
import type { IMediaVariant } from './posts.interface';

function published(url: string | null | undefined) {
  if (!url || !/^https?:\/\/[^\s]+$/i.test(url)) throw new NotFoundError('Media unavailable');
  return url;
}

// Standard HLS can advertise the same bandwidth for source and a smaller
// rendition. Only use resolution to break ties, never to override bitrate.
function height(variant: IMediaVariant) {
  const label = /^(\d{2,4})p$/i.exec(variant.resolution);
  return label ? Number(label[1]) : Number.MAX_SAFE_INTEGER;
}

// Prefer the lowest-bandwidth published rendition. The unedited source can
// contain private frames or muted audio and must never be a fallback.
function videoUrl(variants: IMediaVariant[], playback?: string | null) {
  const variant = variants.filter(v => Number.isFinite(v.bandwidth) && v.bandwidth > 0 && /\.m3u8(?:[?#]|$)/i.test(v.url))
    .sort((a, b) => a.bandwidth - b.bandwidth || height(a) - height(b))[0];
  if (variant) return published(variant.url);
  if (playback && /\.(?:mp4|m3u8)(?:[?#]|$)/i.test(playback)) return published(playback);
  throw new NotFoundError('This video has no downloadable rendition');
}

export async function authorizeDownload(postId: string, actor: string) {
  const post = await Post.findOne({ _id: postId, isDeleted: false })
    .select('user visibility mediaType mediaProcessingStatus mediaUrl playbackUrl mediaVariants media.url media.playbackUrl media.processingStatus media.variants')
    .lean();
  if (!post || post.mediaType === 'text' || !(await visibleFeedPosts(actor, [post], false)).allowed.has(String(post._id))) {
    throw new NotFoundError('Media unavailable');
  }
  const authorId = String(post.user);
  if (actor !== authorId) {
    const creator = await User.findById(authorId).select('privacy.downloads privacy.privateAccount').lean();
    if (!creator) throw new NotFoundError('Media unavailable');
    if (post.visibility !== 'public' || creator.privacy?.privateAccount) {
      throw new AppError({ code: 'DOWNLOAD_AUDIENCE', statusCode: 403, message: 'Only public posts from public accounts can be downloaded' });
    }
    if (creator.privacy?.downloads === false) {
      throw new AppError({ code: 'DOWNLOAD_DISABLED', statusCode: 403, message: 'Downloads are off for this post' });
    }
  }
  const type = post.mediaType;
  const files = type === 'video'
    ? [{ type, url: videoUrl(post.mediaVariants?.length ? post.mediaVariants : post.media?.[0]?.variants ?? [],
        post.playbackUrl || post.media?.[0]?.playbackUrl || post.mediaUrl || post.media?.[0]?.url) }]
    : (post.media?.length ? post.media : [{ url: post.mediaUrl }]).map(item => ({ type, url: published(item.url) }));
  return { postId: String(post._id), authorId, mediaType: type, files };
}
