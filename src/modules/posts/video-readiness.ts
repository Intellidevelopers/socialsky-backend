/** Match the mobile player's handling of legacy videos without a processing job. */
export function isVideoReadyForPlayback(post: any): boolean {
  if (post?.mediaType !== 'video') return true;
  const media = Array.isArray(post.media) ? post.media[0] : undefined;
  const status = post.mediaProcessingStatus ?? media?.processingStatus;
  if (status === 'ready') return true;
  if (status != null && status !== 'none') return false;
  return Boolean(post.playbackUrl || post.mediaUrl || media?.playbackUrl || media?.url);
}
