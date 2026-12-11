import { Types } from 'mongoose';
import Post from '../posts/posts.schema';
import { Follow } from '../follow/follow.schema';
import { RANKING_CONFIG } from './ranking.config';
import { eligibilityService } from './eligibility.service';

// Fields required by FeatureService and client presentation
const CANDIDATE_PROJECTION =
  '_id text mediaType mediaUrl originalMediaUrl playbackUrl playbackKey storageKey ' +
  'mediaThumbnail mediaDuration mediaProcessingStatus mediaVariants thumbnails media previewUrl ' +
  'isReel sound audioSettings textOverlays textTemplateId ' +
  'visibility allowComments background likes bookmarks reposts notInterestedBy views ' +
  'totalWatchTimeSeconds completedViews sharesCount hashtags user comments createdAt updatedAt';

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
      Post.find({ ...baseMatch, createdAt: { $gte: since } }, CANDIDATE_PROJECTION)
        .populate('user', '_id username fullName profilePhoto')
        .populate('sound', '_id title artist audioUrl duration')
        .sort({ createdAt: -1 })
        .limit(freshLimit)
        .lean(),

      // 2. Popular candidates
      Post.find(baseMatch, CANDIDATE_PROJECTION)
        .populate('user', '_id username fullName profilePhoto')
        .populate('sound', '_id title artist audioUrl duration')
        .sort({ views: -1, _id: -1 })
        .limit(popularLimit)
        .lean(),

      // 3. Interest matched candidates
      interests.length > 0
        ? Post.find(
            { ...baseMatch, hashtags: { $in: interests.map(i => i.toLowerCase()) } },
            CANDIDATE_PROJECTION
          )
            .populate('user', '_id username fullName profilePhoto')
            .populate('sound', '_id title artist audioUrl duration')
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
        if (eligibilityService.isPostEligible(post, viewerId ?? undefined, followingIds, blockedUserIds)) {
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

    const allowedFollowing = followingIds.filter(
      id => !blockedUserIds.some(blocked => blocked.toString() === id.toString())
    );

    if (allowedFollowing.length === 0) return [];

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
      CANDIDATE_PROJECTION
    )
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration')
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    return posts.filter(post => eligibilityService.isPostEligible(post, viewerId, followingIds, blockedUserIds))
      .map((post: any) => ({ ...post, repostedByFollowed: (post.reposts || []).some((id: any) => allowedFollowing.some(f => String(f) === String(id))) }));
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

    const friendIds = mutualFollows
      .map((relationship: any) => relationship.follower as Types.ObjectId)
      .filter((id: Types.ObjectId) => !blockedUserIds.some((blocked) => blocked.toString() === id.toString()));

    if (friendIds.length === 0) return [];

    const excludedObjectIds = this.toObjectIds(excludedPostIds);
    const posts = await Post.find(
      {
        user: { $in: friendIds },
        isDeleted: false,
        visibility: { $in: ['public', 'friends'] },
        mediaProcessingStatus: { $in: ['ready', 'none'] },
        ...(excludedObjectIds.length > 0 ? { _id: { $nin: excludedObjectIds } } : {}),
      },
      CANDIDATE_PROJECTION
    )
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();

    return posts.filter(post =>
      eligibilityService.isPostEligible(post, viewerId, followingIds, blockedUserIds)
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
    const excludedObjectIds = this.toObjectIds(excludedPostIds);
    const match: Record<string, any> = {
      isDeleted: false,
      mediaProcessingStatus: { $in: ['ready', 'none'] },
      visibility: viewerId ? { $in: ['public', 'friends'] } : 'public',
      ...(excludedObjectIds.length ? { _id: { $nin: excludedObjectIds } } : {}),
      ...(blockedUserIds.length ? { user: { $nin: blockedUserIds } } : {}),
    };

    const posts = await Post.find(match, CANDIDATE_PROJECTION)
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration')
      .sort({ createdAt: -1, _id: -1 })
      .limit(Math.min(limit, 100))
      .lean();

    return posts.filter((post) => eligibilityService.isPostEligible(
      post,
      viewerId ?? undefined,
      followingIds,
      blockedUserIds
    ));
  }

  /**
   * Fetch a cached feed-session page by exact post IDs while preserving the
   * precomputed ranking order from the first page request.
   */
  async getCandidatesByIds(
    ids: string[],
    viewerId: Types.ObjectId | null | undefined,
    followingIds: Types.ObjectId[] = [],
    blockedUserIds: Types.ObjectId[] = []
  ): Promise<any[]> {
    if (ids.length === 0) return [];

    const objectIds = ids
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    if (objectIds.length === 0) return [];

    const posts = await Post.find(
      {
        _id: { $in: objectIds },
        isDeleted: false,
        mediaProcessingStatus: { $in: ['ready', 'none', null] },
      },
      CANDIDATE_PROJECTION
    )
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration')
      .lean();

    const byId = new Map(posts.map((post: any) => [post._id.toString(), post]));
    return ids
      .map((id) => byId.get(id))
      .map((post: any) => post ? { ...post, repostedByFollowed: (post.reposts || []).some((id: any) => followingIds.some(f => String(f) === String(id))) } : post)
      .filter((post) => post && eligibilityService.isPostEligible(
        post,
        viewerId ?? undefined,
        followingIds,
        blockedUserIds
      ));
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
      CANDIDATE_PROJECTION
    )
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration')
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
