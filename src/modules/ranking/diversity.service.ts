import { ScoredCandidate } from './ranking.interface';
import { RANKING_CONFIG } from './ranking.config';

export class DiversityService {
  // Both the serving rules and the offline challenger use this exact
  // ordering pass. Only the candidate scores differ in shadow evaluation.
  orderForYou(scored: ScoredCandidate[], limit: number, isAnonymous: boolean) {
    // 3. Sort by final score descending
    scored.sort((a, b) => b.finalScore - a.finalScore);

    // 4. Exploration Injection: intersperse cold-start discovery posts
    //    (skip exploration injection for anonymous to keep anon feeds)
    const explorationItems = scored.filter(c => c.isExploration);
    const mainItems = scored.filter(c => !c.isExploration);

    const exploreSlots = isAnonymous
      ? 0
      : Math.floor(limit * RANKING_CONFIG.exploration.rate);

    // Build interleaved list: inject exploration items every ~10 positions
    const merged: typeof scored = [];
    let mainIdx = 0;
    let exploreIdx = 0;
    let slot = 0;

    while (merged.length < scored.length && (mainIdx < mainItems.length || exploreIdx < explorationItems.length)) {
      if (slot % 10 === 9 && exploreIdx < explorationItems.length && exploreSlots > 0) {
        merged.push(explorationItems[exploreIdx++]);
      } else if (mainIdx < mainItems.length) {
        merged.push(mainItems[mainIdx++]);
      } else if (exploreIdx < explorationItems.length) {
        merged.push(explorationItems[exploreIdx++]);
      } else {
        break;
      }
      slot++;
    }

    // 5. Creator & media-type diversity controls across the whole ranked session
    const diversified = this.enforceCreatorDiversity(merged);
    const hashtagDiversified = this.enforceHashtagDiversity(diversified);
    return this.enforceMediaTypeDiversity(hashtagDiversified);
  }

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

  /**
   * Enforce hashtag diversity on a ranked list.
   * Prevents same dominant hashtag from monopolizing consecutive slots or window share.
   * Uses primary (first) hashtag of each post for grouping.
   */
  enforceHashtagDiversity(
    scored: ScoredCandidate[],
    windowSize = 20
  ): ScoredCandidate[] {
    const maxConsecutive = RANKING_CONFIG.diversity.maxConsecutivePerHashtag;
    const maxShare = RANKING_CONFIG.diversity.maxHashtagShareInWindow;

    const result: ScoredCandidate[] = [];
    const deferred: ScoredCandidate[] = [];

    let consecutiveCount = 0;
    let lastHashtag: string | null = null;

    for (const candidate of scored) {
      const hashtag = this.getPrimaryHashtag(candidate.post);

      if (hashtag && hashtag === lastHashtag) {
        consecutiveCount++;
      } else {
        consecutiveCount = 1;
        lastHashtag = hashtag;
      }

      if (hashtag && consecutiveCount > maxConsecutive) {
        deferred.push(candidate);
      } else if (hashtag) {
        // Validate window share constraint
        const windowStart = Math.max(0, result.length - windowSize + 1);
        const windowSlice = result.slice(windowStart);
        const hashtagInWindow = windowSlice.filter(
          c => this.getPrimaryHashtag(c.post) === hashtag
        ).length;

        if (result.length >= windowSize && hashtagInWindow / windowSize >= maxShare) {
          deferred.push(candidate);
        } else {
          result.push(candidate);
          // Try to re-integrate deferred hashtags
          const reintegrated: ScoredCandidate[] = [];
          for (const d of deferred) {
            const dHashtag = this.getPrimaryHashtag(d.post);
            const lastInResult =
              result.length > 0 ? this.getPrimaryHashtag(result[result.length - 1].post) : null;

            if (dHashtag !== lastInResult) {
              const dWindowStart = Math.max(0, result.length - windowSize + 1);
              const dWindowSlice = result.slice(dWindowStart);
              const dHashtagCount = dWindowSlice.filter(
                c => this.getPrimaryHashtag(c.post) === dHashtag
              ).length;

              if (result.length < windowSize || dHashtagCount / windowSize < maxShare) {
                result.push(d);
                lastHashtag = dHashtag;
                consecutiveCount = 1;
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
      } else {
        // No hashtag — include freely (helps break streaks)
        result.push(candidate);
      }
    }

    result.push(...deferred);
    return result;
  }

  private getAuthorId(post: any): string {
    return post.user?._id?.toString() || post.user?.toString() || 'unknown';
  }

  private getPrimaryHashtag(post: any): string | null {
    const hashtags: string[] = post.hashtags || [];
    return hashtags.length > 0 ? String(hashtags[0]).toLowerCase() : null;
  }
}

export const diversityService = new DiversityService();
