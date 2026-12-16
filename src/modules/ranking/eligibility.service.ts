import { Types } from 'mongoose';
import { isVideoReadyForPlayback } from '../posts/video-readiness';

function includesAuthor(ids: Types.ObjectId[] | ReadonlySet<string>, id: string) {
  return Array.isArray(ids) ? ids.some(other => String(other) === id) : ids.has(id);
}

export class EligibilityService {
  /**
   * Centralized eligibility checker.
   * Excludes deleted posts, unpublished media, blocked creators, and private content without permission.
   */
  isPostEligible(
    post: any,
    viewerId?: Types.ObjectId,
    followingIds: Types.ObjectId[] | ReadonlySet<string> = [],
    blockedUserIds: Types.ObjectId[] | ReadonlySet<string> = []
  ): boolean {
    if (!post) return false;

    // 1. Soft Delete check
    if (post.isDeleted) return false;

    // 2. Media readiness: include playable legacy videos, but not pending or failed uploads
    if (!isVideoReadyForPlayback(post)) {
      return false;
    }

    const postAuthorIdStr = post.user?._id?.toString() || post.user?.toString();
    const viewerIdStr = viewerId?.toString();

    // Author always has access to their own content
    if (viewerIdStr && postAuthorIdStr === viewerIdStr) {
      return true;
    }

    // 3. Blocked users check
    if (includesAuthor(blockedUserIds, postAuthorIdStr)) {
      return false;
    }

    // 4. "Not Interested" negative feedback filter
    if (viewerId && post.hiddenByViewer) return false;
    if (viewerId && Array.isArray(post.notInterestedBy)) {
      if (post.notInterestedBy.some((id: any) => id.toString() === viewerIdStr)) {
        return false;
      }
    }

    // 5. Visibility constraints
    const visibility = post.visibility || 'public';
    if (visibility === 'private') {
      return false; // Only author can see private
    }

    if (visibility === 'friends') {
      // Must follow the creator
      if (!includesAuthor(followingIds, postAuthorIdStr)) {
        return false;
      }
    }

    return true;
  }
}

export const eligibilityService = new EligibilityService();
