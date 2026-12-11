import { Types } from 'mongoose';
import { isVideoReadyForPlayback } from '../posts/video-readiness';

export class EligibilityService {
  /**
   * Centralized eligibility checker.
   * Excludes deleted posts, unpublished media, blocked creators, and private content without permission.
   */
  isPostEligible(
    post: any,
    viewerId?: Types.ObjectId,
    followingIds: Types.ObjectId[] = [],
    blockedUserIds: Types.ObjectId[] = []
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
    if (blockedUserIds.some(id => id.toString() === postAuthorIdStr)) {
      return false;
    }

    // 4. "Not Interested" negative feedback filter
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
      if (!followingIds.some(id => id.toString() === postAuthorIdStr)) {
        return false;
      }
    }

    return true;
  }
}

export const eligibilityService = new EligibilityService();
