// Never pass a video source or playlist to an image view.
export function publicationCovers(post: any): string[] {
  const first = post.media?.[0];
  const image = post.mediaType === 'image';
  // Older worker generations stored just the published master. Our HLS
  // writer puts the poster alongside it, independent of the source upload.
  const master = post.playbackUrl || first?.playbackUrl || post.mediaUrl || first?.url;
  const poster = typeof master === 'string' && /\/hls\/(?:[\w-]+\/)?master\.m3u8$/i.test(master)
    ? master.replace(/master\.m3u8$/i, 'large.webp') : undefined;
  const urls = [post.thumbnails?.small, first?.thumbnails?.small, post.thumbnails?.medium,
    first?.thumbnails?.medium, first?.thumbnail, post.mediaThumbnail, post.thumbnails?.large,
    first?.thumbnails?.large, post.thumbnailUrl, post.thumbnail, first?.thumbnailUrl,
    post.mediaAsset?.thumbnailUrl, ...(image ? [first?.url, post.mediaUrl] : [post.mediaThumbnail || first?.thumbnail ? undefined : poster])];
  return [...new Set<string>(urls.filter(url => typeof url === 'string' && /^https?:\/\//i.test(url) &&
    !/\.(m3u8|mp4|mov|webm|m4v)(?:[?#]|$)/i.test(url) &&
    (image || ![post.mediaUrl, first?.url, post.playbackUrl, first?.playbackUrl].includes(url))))];
}

export function postThumbnail(post: any): string | undefined {
  return publicationCovers(post)[0];
}
