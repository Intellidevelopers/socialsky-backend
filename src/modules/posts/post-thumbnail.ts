// Never pass a video source or playlist to an image view.
export function postThumbnail(post: any): string | undefined {
  const first = post.media?.[0];
  const image = post.mediaType === 'image';
  const urls = [post.thumbnails?.small, first?.thumbnails?.small, post.thumbnails?.medium,
    first?.thumbnails?.medium, first?.thumbnail, post.mediaThumbnail, post.thumbnails?.large,
    first?.thumbnails?.large, ...(image ? [first?.url, post.mediaUrl] : [])];
  return urls.find(url => typeof url === 'string' && /^https?:\/\//i.test(url) &&
    !/\.(m3u8|mp4|mov|webm|m4v)(?:[?#]|$)/i.test(url) &&
    (image || ![post.mediaUrl, first?.url, post.playbackUrl, first?.playbackUrl].includes(url)));
}
