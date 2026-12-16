import { User } from '../auth/auth.schema';
import type { InteractionAudience } from '../auth/auth.interface';
import { Follow } from '../follow/follow.schema';

type AudienceKey = 'comments' | 'mentions' | 'messageRequests' | 'followingList' | 'likedVideos';

// Old accounts already allowed comments, mentions, requests and following lists.
// A missing liked-videos setting must never disclose the private favorites list.
export function audienceAllows(choice: InteractionAudience | undefined, follows: boolean) {
  return choice === undefined || choice === 'everyone' || (choice === 'followers' && follows);
}

// Called after the ordinary block and visibility checks. Existing followers are
// directional. Following the actor is not the same as being followed by them.
export async function canInteract(key: AudienceKey, owner: string, actor: string) {
  if (owner === actor) return true;
  const user = await User.findOne({
    _id: owner, isEmailVerified: true, suspendedAt: null, deletedAt: null, blockedUsers: { $ne: actor },
  }).select('privacy.' + key).lean();
  if (!user) return false;
  const choice = user.privacy?.[key];
  if (key === 'likedVideos' && choice === undefined) return false;
  const follows = choice === 'followers' && !!await Follow.exists({ follower: actor, following: owner });
  return audienceAllows(choice, follows);
}
