import { audienceAllows } from '../../modules/privacy-safety/interactions';
import { Types } from 'mongoose';
import { User } from '../../modules/auth/auth.schema';
import { Follow } from '../../modules/follow/follow.schema';

export const MENTION_REGEX = /(^|[^\w])@([a-zA-Z0-9_]{3,30})\b/g;
export const HASHTAG_REGEX = /(^|[^\w])#([a-zA-Z0-9_]{1,80})\b/g;

export const extractMentionUsernames = (text = ''): string[] => {
  const usernames = new Set<string>();
  for (const match of text.matchAll(MENTION_REGEX)) {
    usernames.add(String(match[2]).toLowerCase());
  }
  return [...usernames];
};

export const normalizeHashtag = (tag: string): string =>
  tag.trim().replace(/^#/, '').toLowerCase();

export const extractHashtags = (text = ''): string[] => {
  const tags = new Set<string>();
  for (const match of text.matchAll(HASHTAG_REGEX)) {
    const tag = normalizeHashtag(String(match[2]));
    if (tag) tags.add(tag);
  }
  return [...tags];
};

export const toSlug = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const resolveMentionedUsers = async (
  text: string,
  actorId: Types.ObjectId
): Promise<Array<{ _id: Types.ObjectId; username: string; fullName?: string }>> => {
  const usernames = extractMentionUsernames(text);
  if (usernames.length === 0) return [];

  const actor = await User.findById(actorId).select('blockedUsers').lean();
  const users = await User.find({
    username: { $in: usernames },
    _id: { $ne: actorId, $nin: (actor as any)?.blockedUsers || [] },
    blockedUsers: { $ne: actorId },
    'privacy.profileDiscovery': { $ne: false },
    'privacy.mentions': { $ne: 'nobody' },
    isEmailVerified: true, suspendedAt: null, deletedAt: null,
  })
    .select('_id username fullName privacy')
    .lean();

  const followed = await Follow.find({
    follower: actorId,
    following: { $in: users.map((user: any) => user._id) },
  }).select('following').lean();
  const followedIds = new Set(followed.map((entry: any) => entry.following.toString()));

  return users.filter((user: any) =>
    (!user.privacy?.privateAccount || followedIds.has(user._id.toString())) &&
    audienceAllows(user.privacy?.mentions, followedIds.has(String(user._id)))
  ).map((user: any) => ({
    _id: user._id,
    username: user.username,
    fullName: user.fullName,
  }));
};
