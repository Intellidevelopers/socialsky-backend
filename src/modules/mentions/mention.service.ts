import { audienceAllows } from '../privacy-safety/interactions';
import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import { Follow } from '../follow/follow.schema';
import { notificationService } from '../notifications/notifications.service';
import { resolveMentionedUsers } from '../../shared/utils/social-text.util';
import logger from '../../shared/logger';
import { Mention } from './mention.schema';
import { CreateMentionsInput } from './mention.types';

const mentionNotificationType = (sourceType: string) => {
  if (sourceType === 'reel') return 'mention_reel';
  if (sourceType === 'story') return 'mention_story';
  if (sourceType === 'comment' || sourceType === 'reply') return 'mention_comment';
  return 'mention_post';
};

export class MentionService {
  async createMentions(input: CreateMentionsInput): Promise<Types.ObjectId[]> {
    const users = await resolveMentionedUsers(input.text, input.actorId);
    if (users.length === 0) return [];

    const mentionIds: Types.ObjectId[] = [];
    for (const user of users) {
      try {
        const mention = await Mention.findOneAndUpdate(
          {
            mentionedUserId: user._id,
            sourceType: input.sourceType,
            sourceId: input.sourceId,
            commentId: input.commentId || null,
            replyId: input.replyId || null,
          },
          {
            $setOnInsert: {
              userId: input.actorId,
              mentionedUserId: user._id,
              sourceType: input.sourceType,
              sourceId: input.sourceId,
              postId: input.postId || (input.sourceType === 'post' || input.sourceType === 'reel' ? input.sourceId : null),
              commentId: input.commentId || null,
              replyId: input.replyId || null,
              text: input.text,
            },
          },
          { upsert: true, returnDocument: 'after' }
        );

        mentionIds.push(mention._id as Types.ObjectId);
        notificationService.createNotification({
          recipient: user._id,
          sender: input.actorId,
          type: mentionNotificationType(input.sourceType) as any,
          storyId: input.sourceType === 'story' ? input.sourceId : undefined,
          post: input.postId || (input.sourceType === 'post' || input.sourceType === 'reel' ? input.sourceId : undefined),
          comment: input.commentId || undefined,
          reply: input.replyId || undefined,
          text: input.sourceType === 'story' ? undefined : input.text,
        }).catch((error) => logger.error('Mention notification failed:', error));
      } catch (error: any) {
        if (error?.code !== 11000) logger.error('Mention creation failed:', error);
      }
    }

    return mentionIds;
  }

  async autocomplete(query: string, actorId: Types.ObjectId, limit = 10) {
    const sanitized = query.replace(/^@/, '').trim();
    const pageSize = Math.min(limit, 20);
    const actor = await User.findById(actorId).select('blockedUsers').lean();
    const filter: any = {
      _id: { $ne: actorId, $nin: (actor as any)?.blockedUsers || [] },
      'privacy.profileDiscovery': { $ne: false },
      'privacy.mentions': { $ne: 'nobody' },
      isEmailVerified: true, suspendedAt: null, deletedAt: null,
      blockedUsers: { $ne: actorId },
    };

    if (sanitized.length > 0) {
      const regex = { $regex: `^${sanitized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, $options: 'i' };
      filter.$or = [{ username: regex }, { fullName: regex }];
    }

    const candidates = await User.find(filter)
      .select('_id username fullName profilePhoto privacy')
      .sort(sanitized ? { username: 1 } : { createdAt: -1 })
      .limit(pageSize * 3)
      .lean();

    const ids = candidates.map((user: any) => user._id);
    const followed = await Follow.find({ follower: actorId, following: { $in: ids } })
      .select('following')
      .lean();
    const followedIds = new Set(followed.map((entry: any) => entry.following.toString()));

    return candidates
      .filter(user => (!user.privacy?.privateAccount || followedIds.has(String(user._id))) &&
        audienceAllows(user.privacy?.mentions, followedIds.has(String(user._id))))
      .sort((a: any, b: any) => Number(followedIds.has(b._id.toString())) - Number(followedIds.has(a._id.toString())))
      .slice(0, pageSize)
      .map(({ privacy: _privacy, ...user }: any) => user);
  }
}

export const mentionService = new MentionService();
