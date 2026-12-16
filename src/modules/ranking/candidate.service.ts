import { Types } from 'mongoose';
import Post from '../posts/posts.schema';
import { Follow } from '../follow/follow.schema';
import { RANKING_CONFIG } from './ranking.config';
import { eligibilityService } from './eligibility.service';

// Do not transport thread bodies, interactions, media manifests or populated
// documents just to score a candidate. These expressions preserve array counts
// for legacy rows without relying on backfilled or denormalized counters.
const rows = (field: string) => ({ $ifNull: ['$' + field, []] });
const count = (field: string) => ({ $size: rows(field) });
const activeComments = { $size: { $filter: {
  input: rows('comments'), as: 'comment', cond: { $not: ['$$comment.isDeleted'] },
} } };
const includes = (field: string, id?: Types.ObjectId | null) =>
  id ? { $in: [id, rows(field)] } : { $literal: false };

export const scoreProjection = (viewerId?: Types.ObjectId | null): Record<string, unknown> => ({
  _id: 1, user: 1, visibility: 1, createdAt: 1, mediaType: 1, mediaDuration: 1, mediaProcessingStatus: 1,
  mediaUrl: 1, playbackUrl: 1, 'media.processingStatus': 1, 'media.url': 1, 'media.playbackUrl': 1,
  views: 1, completedViews: 1, totalWatchTimeSeconds: 1, sharesCount: 1, hashtags: 1,
  likesCount: count('likes'), commentsCount: activeComments, bookmarksCount: count('bookmarks'),
  hiddenByViewer: includes('notInterestedBy', viewerId), notInterestedCount: count('notInterestedBy'),
});

const winnerProjection = (viewerId?: Types.ObjectId | null): Record<string, unknown> => ({
  _id: 1, user: 1, visibility: 1, text: 1, mediaType: 1, mediaUrl: 1, playbackUrl: 1,
  mediaThumbnail: 1, mediaDuration: 1, mediaProcessingStatus: 1, mediaVariants: 1, thumbnails: 1, media: 1,
  previewUrl: 1, isReel: 1, sound: 1, audioSettings: 1, textOverlays: 1, textTemplateId: 1, textStyle: 1,
  allowComments: 1, background: 1, views: 1, sharesCount: 1, hashtags: 1, createdAt: 1, updatedAt: 1,
  likesCount: count('likes'), commentsCount: activeComments, bookmarksCount: count('bookmarks'), repostsCount: count('reposts'),
  isLiked: includes('likes', viewerId), isBookmarked: includes('bookmarks', viewerId), isReposted: includes('reposts', viewerId),
  hiddenByViewer: includes('notInterestedBy', viewerId),
});

export class CandidateService {
  /**
   * Bounded Candidate Generation for For You feed.
   * Pulls a diversified bounded pool of eligible candidates:
   *  - Recent content (exploring newest uploads)
   *  - High engagement content (proven community value)
   *  - Topic/interest matched content
   */
  async getForYouCandidates(
    viewerId: Types.ObjectId | null | undefined,
    interests: string[] = [],
    followingIds: Types.ObjectId[] = [],
    blockedUserIds: Types.ObjectId[] = [],
    excludedPostIds: string[] = [],
    limit: number = RANKING_CONFIG.candidateLimits.forYou
  ): Promise<any[]> {
    const followed = new Set(followingIds.map(String));
    const blocked = new Set(blockedUserIds.map(String));
    const excludedObjectIds = this.toObjectIds(excludedPostIds);
    const baseMatch: Record<string, any> = {
      isDeleted: false,
      visibility: 'public', // Anonymous users only see public — no 'friends'
      mediaProcessingStatus: { $in: ['ready', 'none'] },
    };

    // For authenticated users, allow 'friends' visibility (from followed creators)
    if (viewerId) {
      baseMatch.visibility = { $in: ['public', 'friends'] };
    }

    if (blockedUserIds.length > 0) {
      baseMatch.user = { $nin: blockedUserIds };
    }

    if (excludedObjectIds.length > 0) {
      baseMatch._id = { $nin: excludedObjectIds };
    }

    // Partition candidate retrieval into 3 balanced streams:
    // 1. Fresh Candidates (last 72 hours) - 50%
    // 2. High Engagement Candidates - 30%
    // 3. User Interest Match Candidates - 20%
    const freshLimit = Math.floor(limit * 0.50);
    const popularLimit = Math.floor(limit * 0.30);
    const interestLimit = Math.floor(limit * 0.20);

    const since = new Date(Date.now() - 72 * 60 * 60 * 1000);

    const [freshCandidates, popularCandidates, interestCandidates] = await Promise.all([
      // 1. Fresh candidates
      Post.find({ ...baseMatch, createdAt: { $gte: since } }, scoreProjection(viewerId))
        .sort({ createdAt: -1 })
        .limit(freshLimit)
        .lean(),

      // 2. Popular candidates
      Post.find(baseMatch, scoreProjection(viewerId))
        .sort({ views: -1, _id: -1 })
        .limit(popularLimit)
        .lean(),

      // 3. Interest matched candidates
      interests.length > 0
        ? Post.find(
            { ...baseMatch, hashtags: { $in: interests.map(i => i.toLowerCase()) } },
            scoreProjection(viewerId)
          )
            .sort({ views: -1, _id: -1 })
            .limit(interestLimit)
            .lean()
        : Promise.resolve([]),
    ]);

    // Deduplicate candidates
    const candidateMap = new Map<string, any>();
    for (const post of [...freshCandidates, ...popularCandidates, ...interestCandidates]) {
      const idStr = post._id.toString();
      if (!candidateMap.has(idStr)) {
        if (eligibilityService.isPostEligible(post, viewerId ?? undefined, followed, blocked)) {
          candidateMap.set(idStr, post);
        }
      }
    }

    return Array.from(candidateMap.values());
  }

  /**
   * Bounded Candidate Generation for Following feed.
   * Gathers content published exclusively by creators the user follows.
   */
  async getFollowingCandidates(
    viewerId: Types.ObjectId,
    followingIds: Types.ObjectId[],
    blockedUserIds: Types.ObjectId[] = [],
    excludedPostIds: string[] = [],
    limit: number = RANKING_CONFIG.candidateLimits.following
  ): Promise<any[]> {
    if (followingIds.length === 0) return [];

    const blocked = new Set(blockedUserIds.map(String));
    const allowedFollowing = followingIds.filter(id => !blocked.has(String(id)));

    if (allowedFollowing.length === 0) return [];

    const followed = new Set(allowedFollowing.map(String));
    const excludedObjectIds = this.toObjectIds(excludedPostIds);

    const posts = await Post.find(
      {
        $or: [
          { user: { $in: allowedFollowing }, visibility: { $in: ['public', 'friends'] } },
          { reposts: { $in: allowedFollowing }, visibility: 'public' },
        ],
        isDeleted: false,
        mediaProcessingStatus: { $in: ['ready', 'none', null] },
        ...(excludedObjectIds.length > 0 ? { _id: { $nin: excludedObjectIds } } : {}),
      },
      { ...scoreProjection(viewerId), repostedByFollowed: { $gt: [
        { $size: { $setIntersection: [rows('reposts'), allowedFollowing] } }, 0,
      ] } }
    )
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    return posts.filter(post => eligibilityService.isPostEligible(post, viewerId, followed, blocked))
      .map((post: any) => ({ ...post, repostedByFollowed: post.repostedByFollowed ?? post.reposts?.some((id: any) => followed.has(String(id))) }));
  }

  /**
   * Mutual follows are SocialSky friends. Keep this distinct from Following:
   * a creator appears here only when both accounts follow one another.
   */
  async getFriendsCandidates(
    viewerId: Types.ObjectId,
    followingIds: Types.ObjectId[],
    blockedUserIds: Types.ObjectId[] = [],
    excludedPostIds: string[] = [],
    limit: number = RANKING_CONFIG.candidateLimits.following
  ): Promise<any[]> {
    if (followingIds.length === 0) return [];

    const mutualFollows = await Follow.find({
      follower: { $in: followingIds },
      following: viewerId,
    }).select('follower').lean();

    const blocked = new Set(blockedUserIds.map(String));
    const friendIds = mutualFollows
      .map((relationship: any) => relationship.follower as Types.ObjectId)
      .filter((id: Types.ObjectId) => !blocked.has(String(id)));

    if (friendIds.length === 0) return [];

    const followed = new Set(followingIds.map(String));
    const excludedObjectIds = this.toObjectIds(excludedPostIds);
    const posts = await Post.find(
      {
        user: { $in: friendIds },
        isDeleted: false,
        visibility: { $in: ['public', 'friends'] },
        mediaProcessingStatus: { $in: ['ready', 'none'] },
        ...(excludedObjectIds.length > 0 ? { _id: { $nin: excludedObjectIds } } : {}),
      },
      scoreProjection(viewerId)
    )
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();

    return posts.filter(post =>
      eligibilityService.isPostEligible(post, viewerId, followed, blocked)
    );
  }

  /**
   * Low-priority discovery tail used after a primary recommendation pool is
   * exhausted. It deliberately uses the same visibility and eligibility rules
   * as ranked candidates, so it cannot leak private, blocked, deleted, or
   * unprocessed posts into any feed.
   */
  async getForYouFallbackCandidates(
    viewerId: Types.ObjectId | null | undefined,
    followingIds: Types.ObjectId[] = [],
    blockedUserIds: Types.ObjectId[] = [],
    excludedPostIds: string[] = [],
    limit = 50
  ): Promise<any[]> {
    const followed = new Set(followingIds.map(String));
    const blocked = new Set(blockedUserIds.map(String));
    const excludedObjectIds = this.toObjectIds(excludedPostIds);
    const match: Record<string, any> = {
      isDeleted: false,
      mediaProcessingStatus: { $in: ['ready', 'none'] },
      visibility: viewerId ? { $in: ['public', 'friends'] } : 'public',
      ...(excludedObjectIds.length ? { _id: { $nin: excludedObjectIds } } : {}),
      ...(blockedUserIds.length ? { user: { $nin: blockedUserIds } } : {}),
    };

    const posts = await Post.find(match, scoreProjection(viewerId))
      .sort({ createdAt: -1, _id: -1 })
      .limit(Math.min(limit, 100))
      .lean();

    return posts.filter((post) => eligibilityService.isPostEligible(
      post,
      viewerId ?? undefined,
      followed,
      blocked
    ));
  }

  async hydrateWinners(ids: string[], viewer?: Types.ObjectId | null): Promise<any[]> {
    if (!ids.length) return [];
    return Post.find({ _id: { $in: ids }, isDeleted: false }, winnerProjection(viewer))
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration source')
      .lean();
  }

  /**
   * Bounded Candidate Generation for Hashtag discovery.
   */
  async getHashtagCandidates(
    tag: string,
    limit: number = RANKING_CONFIG.candidateLimits.hashtag
  ): Promise<any[]> {
    const normalizedTag = tag.trim().toLowerCase().replace(/^#/, '');

    const posts = await Post.find(
      {
        hashtags: normalizedTag,
        isDeleted: false,
        visibility: 'public',
        mediaProcessingStatus: { $in: ['ready', 'none'] },
      },
      scoreProjection()
    )
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return posts.filter(post => eligibilityService.isPostEligible(post));
  }

  private toObjectIds(ids: string[]): Types.ObjectId[] {
    return [...new Set(ids)]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
  }
}

export const candidateService = new CandidateService();
