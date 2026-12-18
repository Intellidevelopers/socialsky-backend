import { Types } from 'mongoose';
import type { PushNotificationPayload } from '../../jobs/types/job.types';
import type { INotificationsSettings } from '../auth/auth.interface';
import { User } from '../auth/auth.schema';
import type { NotificationType } from '../notifications/notifications.interface';
import { guardianNoticeAllowed } from '../family-settings/guardian-access';

type AlertType = NotificationType | 'new_story' | 'chat_message' | 'share' | 'story_like' | 'story_reply' | 'welcome';
type Category = Exclude<keyof INotificationsSettings, 'pauseAll'>;

// One event can be controlled by multiple switches. A story interaction is
// also a direct message, so either preference can silence the alert.
const categories: Record<AlertType, Category[]> = {
  follow: ['newFollowers'],
  like_post: ['likes'], like_comment: ['likes'], like_reply: ['likes'],
  comment: ['comments'], reply: ['comments'],
  bookmark: ['bookmarks'], profile_view: ['profileViews'],
  mention: ['mentions'], mention_post: ['mentions'], mention_reel: ['mentions'],
  mention_story: ['mentions'], mention_comment: ['mentions'],
  new_post: ['creatorUpdates'], new_reel: ['creatorUpdates'],
  new_story: ['creatorUpdates'], live_started: ['creatorUpdates', 'liveUpdates'],
  chat_message: ['directMessages'], share: ['directMessages'],
  story_like: ['directMessages', 'likes'], story_reply: ['directMessages', 'comments'],
  welcome: [],
  family_pairing: [],
};

const active = { isEmailVerified: true, deletedAt: null, suspendedAt: null };

export async function alertRecipient(recipientId: unknown, type: unknown, senderId?: unknown) {
  if (typeof recipientId !== 'string' || !Types.ObjectId.isValid(recipientId) || typeof type !== 'string') return null;
  if (type === 'new_story' && (typeof senderId !== 'string' || !Types.ObjectId.isValid(senderId))) return null;
  if (type === 'family_pairing' && (typeof senderId !== 'string' || !await guardianNoticeAllowed(recipientId, senderId))) return null;
  const filter = { _id: recipientId, ...active };
  if (type === 'login') {
    // Login alerts have a separate security preference. Social pause does
    // not override it, and turning off login alerts affects pending jobs.
    return User.findOne({ ...filter, 'passwordSecurity.securityEmails.loginAlerts': { $ne: false } })
      .select('pushToken').lean();
  }
  if (!Object.prototype.hasOwnProperty.call(categories, type)) return null;
  const recipient = await User.findOne({
    ...filter, ...(type === 'new_story' && { storyNotificationsFrom: String(senderId) }),
  }).select('pushToken notifications').lean();
  if (!recipient || recipient.notifications?.pauseAll) return null;
  if (categories[type as AlertType].some(key => recipient.notifications?.[key] === false)) return null;
  return recipient;
}

export async function eligiblePushTokens({ pushTokens, data }: PushNotificationPayload): Promise<string[]> {
  if (data && Object.keys(data).length) {
    const recipient = await alertRecipient(data.recipientId, data.type, data.senderId);
    // An account switch, logout or token rotation invalidates the queued token.
    return recipient?.pushToken && pushTokens.includes(recipient.pushToken) ? [recipient.pushToken] : [];
  }
  // Legacy batches with no category cannot establish a specific opt-in.
  // Filter by token using current ownership and reject any opted-out owner.
  const owners = await User.find({ pushToken: { $in: pushTokens } })
    .select('pushToken notifications isEmailVerified deletedAt suspendedAt').lean();
  const allowed = new Set<string>();
  const seen = new Set<string>();
  for (const owner of owners) {
    const token = owner.pushToken;
    if (!token) continue;
    if (seen.has(token) || !owner.isEmailVerified || owner.deletedAt || owner.suspendedAt ||
      owner.notifications?.pauseAll || Object.entries(owner.notifications ?? {}).some(([key, value]) => key !== 'pauseAll' && value === false)) {
      allowed.delete(token);
    } else {
      allowed.add(token);
    }
    seen.add(token);
  }
  return pushTokens.filter(token => allowed.has(token));
}
