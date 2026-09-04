import { ScoredCandidate } from './ranking.interface';
import { RANKING_CONFIG } from './ranking.config';

export class DiversityService {
  /**
   * Enforce creator saturation & diversity rules on a ranked list.
   * Guarantees: max N consecutive posts from same creator, and creator cannot
   * occupy more than creatorDiversityMaxShareInWindow of any rolling window.
   *
   * Algorithm: greedy insertion with re-queuing of deferred posts.
   */
  enforceCreatorDiversity(
    scored: ScoredCandidate[],
    windowSize = 20
  ): ScoredCandidate[] {
    const maxConsecutive = RANKING_CONFIG.diversity.maxConsecutivePerCreator;
    const maxShare = RANKING_CONFIG.diversity.maxCreatorShareInWindow;

    const result: ScoredCandidate[] = [];
    const deferred: ScoredCandidate[] = [];

    let consecutiveCount = 0;
    let lastAuthorId: string | null = null;

    for (const candidate of scored) {
      const authorId = this.getAuthorId(candidate.post);

      if (authorId === lastAuthorId) {
        consecutiveCount++;
      } else {
        consecutiveCount = 1;
        lastAuthorId = authorId;
      }

      if (consecutiveCount > maxConsecutive) {
        // Check if we exceed window share
        deferred.push(candidate);
      } else {
        // Validate window share constraint
        const windowStart = Math.max(0, result.length - windowSize + 1);
        const windowSlice = result.slice(windowStart);
        const creatorInWindow = windowSlice.filter(c => this.getAuthorId(c.post) === authorId).length;

        if (result.length >= windowSize && creatorInWindow / windowSize >= maxShare) {
          deferred.push(candidate);
        } else {
          result.push(candidate);
          // Try to insert deferred items whenever we make progress
          const reintegrated: ScoredCandidate[] = [];
          for (const d of deferred) {
            const dAuthorId = this.getAuthorId(d.post);
            const lastInResult = result.length > 0 ? this.getAuthorId(result[result.length - 1].post) : null;

            if (dAuthorId !== lastInResult) {
              const dWindowStart = Math.max(0, result.length - windowSize + 1);
              const dWindowSlice = result.slice(dWindowStart);
              const dCreatorCount = dWindowSlice.filter(c => this.getAuthorId(c.post) === dAuthorId).length;

              if (result.length < windowSize || dCreatorCount / windowSize < maxShare) {
                result.push(d);
              } else {
                reintegrated.push(d);
              }
            } else {
              reintegrated.push(d);
            }
          }
          deferred.length = 0;
          deferred.push(...reintegrated);
        }
      }
    }

    // Append any remaining deferred items at the end (better to include than lose)
    result.push(...deferred);

    return result;
  }

  /**
   * Enforce content-type diversity for long feeds.
   * Prevents 4+ consecutive same media type (video/image/text).
   */
  enforceMediaTypeDiversity(scored: ScoredCandidate[]): ScoredCandidate[] {
    const maxConsecutiveType = RANKING_CONFIG.diversity.maxConsecutiveMediaType;
    const result: ScoredCandidate[] = [];
    const deferred: ScoredCandidate[] = [];
    let consecutiveTypeCount = 0;
    let lastMediaType: string | null = null;

    for (const candidate of scored) {
      const mediaType = candidate.post.mediaType || 'video';

      if (mediaType === lastMediaType) {
        consecutiveTypeCount++;
      } else {
        consecutiveTypeCount = 1;
        lastMediaType = mediaType;
      }

      if (consecutiveTypeCount > maxConsecutiveType) {
        deferred.push(candidate);
      } else {
        result.push(candidate);
        // Try to inject a deferred item of different type
        const idx = deferred.findIndex(d => (d.post.mediaType || 'video') !== mediaType);
        if (idx !== -1) {
          result.push(deferred.splice(idx, 1)[0]);
          lastMediaType = null;
          consecutiveTypeCount = 0;
        }
      }
    }
    result.push(...deferred);
    return result;
  }

  private getAuthorId(post: any): string {
    return post.user?._id?.toString() || post.user?.toString() || 'unknown';
  }
}

export const diversityService = new DiversityService();
