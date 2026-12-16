import { Types } from 'mongoose';
import { visibleFeedPosts } from '../../shared/services/audience.service';
import { publicPost } from '../../shared/services/public-post';
import Post from '../posts/posts.schema';
import { isVideoReadyForPlayback } from '../posts/video-readiness';
import { candidateService } from './candidate.service';
import { RANKING_CONFIG } from './ranking.config';

type Primary = { kind: 'following' | 'friends'; ids: Set<string>; followingIds: Types.ObjectId[] };
type Winner = { owner: string; visibility: string; isFollowing: boolean; isFollower: boolean };

// Scan the ordered snapshot, counting *examined positions*, including holes.
// The first eligible row beyond the requested window is left for the next page.
export async function feedPage(
  ids: string[], start: number, limit: number, viewer?: Types.ObjectId | null, primary?: Primary
) {
  const viewerId = viewer?.toString();
  const winners = new Map<string, Winner>();
  let next = start;
  scan: while (next < ids.length) {
    const batch = ids.slice(next, next + RANKING_CONFIG.feedSession.scanBatch);
    const rows = await Post.find({
      _id: { $in: batch }, isDeleted: false,
      ...(viewer ? { $or: [{ user: viewer }, { notInterestedBy: { $ne: viewer } }] } : {}),
    }, {
      _id: 1, user: 1, visibility: 1, mediaType: 1, mediaProcessingStatus: 1, playbackUrl: 1, mediaUrl: 1,
      'media.processingStatus': 1, 'media.url': 1, 'media.playbackUrl': 1,
      ...(primary?.kind === 'following' && { repostedByFollowed: { $gt: [
        { $size: { $setIntersection: [{ $ifNull: ['$reposts', []] }, primary.followingIds] } }, 0,
      ] } }),
    }).lean();
    const { allowed, followed, followers } = await visibleFeedPosts(viewerId, rows);
    const byId = new Map(rows.map(row => [String(row._id), row]));
    for (const id of batch) {
      const row = byId.get(id);
      if (row && allowed.has(id)) {
        const owner = String(row.user);
        const isFollowing = followed.has(owner);
        const isFollower = followers.has(owner);
        const passes = !primary?.ids.has(id) || (primary.kind === 'friends'
          ? isFollowing && isFollower
          : isFollowing || (row.visibility === 'public' && (row as any).repostedByFollowed));
        if (passes) {
          if (winners.size === limit) break scan;
          winners.set(id, { owner, visibility: row.visibility, isFollowing, isFollower });
        }
      }
      next++;
    }
  }

  const posts = await candidateService.hydrateWinners([...winners.keys()], viewer);
  const byId = new Map(posts.map(post => [String(post._id), post]));
  const items = [];
  for (const [id, winner] of winners) {
    const post = byId.get(id);
    // Discard rows changed between checking access and hydration.
    if (!post?.user || String(post.user._id) !== winner.owner || post.visibility !== winner.visibility
        || !isVideoReadyForPlayback(post) || (post.hiddenByViewer && winner.owner !== viewerId)) continue;
    const item = publicPost(post, viewerId);
    item.user.isFollowing = winner.isFollowing;
    item.user.isFollower = winner.isFollower;
    items.push(item);
  }
  return { items, next, hasMore: next < ids.length };
}
