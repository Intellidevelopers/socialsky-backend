import { Types } from 'mongoose';
import { cacheService } from '../../shared/services/cache.service';
import Post from '../posts/posts.schema';
import { RANKING_CONFIG } from './ranking.config';

export const reserveVersion = 'rules-' + RANKING_CONFIG.feedAlgorithmVersion + '-reserve-1';
export const reserveKey = 'rank:public:' + reserveVersion;
type Row = { _id: Types.ObjectId; user: Types.ObjectId };

// Build one shared generation on demand. Neither the viewer nor the media
// belongs in this cache. A failed read must never install a partial generation.
export function publicReserve() {
  return cacheService.getOrSet(reserveKey, async () => {
    const batch = Math.floor(RANKING_CONFIG.candidateLimits.forYou / 2);
    const read = (sort: Record<string, -1>) => Post.aggregate<Row>([
      { $match: { isDeleted: false, visibility: 'public', mediaProcessingStatus: { $in: ['ready', 'none'] } } },
      { $sort: sort }, { $limit: batch }, { $project: { _id: 1, user: 1 } },
    ]).option({ maxTimeMS: 100 });
    const [recent, popular] = await Promise.all([read({ createdAt: -1 }), read({ views: -1, _id: -1 })]);

    // Interleave the two sources, then give each creator a turn before
    // showing a second item from any creator. Stable sort retains source order.
    const order = new Map<string, number>();
    const appearances = new Map<string, number>();
    for (let i = 0; i < batch; i++) {
      for (const post of [recent[i], popular[i]]) {
        if (!post || order.has(String(post._id))) continue;
        const creator = String(post.user);
        const seen = appearances.get(creator) ?? 0;
        order.set(String(post._id), seen);
        appearances.set(creator, seen + 1);
      }
    }
    return [...order].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  }, 30);
}
