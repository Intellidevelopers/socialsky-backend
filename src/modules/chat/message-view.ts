import { Types } from 'mongoose';
import { idOf, visibleAuthorIds, visiblePostIds } from '../../shared/services/audience.service';
import { publicPerson } from '../../shared/services/public-post';
import { Story } from '../story/story.schema';
import { IPopulatedMessage } from './chat.interface';

// Resolve target permissions for a whole page, including nested quotes and inbox previews.
export async function messageView(viewer: Types.ObjectId, messages: any[]) {
  const viewerId = String(viewer);
  const rows = messages.flatMap(message => [message, message?.replyTo]).filter(Boolean);
  const shares = rows.map(row => row.metadata).filter(meta => meta?.shareTargetId);
  const targets = (...types: string[]) => shares.filter(meta => types.includes(meta.shareType)).map(meta => String(meta.shareTargetId));
  const storyIds = targets('story').filter(id => Types.ObjectId.isValid(id));
  const [posts, stories] = await Promise.all([
    visiblePostIds(viewerId, targets('post', 'reel')),
    storyIds.length ? Story.find({
      _id: { $in: storyIds }, isDeleted: false, isArchived: false, expiresAt: { $gt: new Date() },
    }).select('user mediaUrl thumbnailUrl').lean() : [],
  ]);
  const authors = await visibleAuthorIds(viewerId, [
    ...targets('profile'), ...stories.map(story => String(story.user)),
    ...rows.map(row => idOf(row.forwardFrom?.user)).filter(Boolean),
  ]);
  const currentStories = new Map(stories.filter(story => authors.has(String(story.user))).map(story => [String(story._id), story]));

  const allowed = (row: any): boolean => {
    if (!row || row.isDeleted || row.deletedFor?.some((id: any) => String(id) === viewerId)) return false;
    const meta = row.metadata;
    if (!meta?.shareType && !meta?.shareTargetId) return true;
    const id = String(meta.shareTargetId);
    if (meta.shareType === 'story') return currentStories.has(id);
    if (meta.shareType === 'profile') return authors.has(id);
    return ['reel', 'post'].includes(meta.shareType) && posts.has(id);
  };
  const format = (row: any, includeReply = true): IPopulatedMessage | null => {
    if (!allowed(row) || !row.sender) return null;
    const { shareType, shareTargetId, storyAction } = row.metadata || {};
    const story = shareType === 'story' ? currentStories.get(String(shareTargetId)) : null;
    const quote = includeReply && row.replyTo?.sender && String(row.replyTo.chat) === String(row.chat)
      ? format(row.replyTo, false) : null;
    return {
      _id: row._id, chat: row.chat, sender: publicPerson(row.sender),
      text: row.text, isDeleted: false, createdAt: row.createdAt, updatedAt: row.updatedAt,
      ...(row.isEdited && { isEdited: true }),
      metadata: shareType ? { shareType, shareTargetId, ...(story && {
        storyAction, storyPreviewUrl: story.thumbnailUrl || story.mediaUrl,
      }) } : undefined,
      media: (row.media || []).map(({ url, mediaType, thumbnail, duration }: any) => ({ url, mediaType, thumbnail, duration })),
      replyTo: quote,
      forwardFrom: row.forwardFrom?.user && authors.has(idOf(row.forwardFrom.user)) ?
        { user: publicPerson(row.forwardFrom.user), message: row.forwardFrom.message } : undefined,
      readBy: (row.readBy || []).filter((id: unknown) => String(id) === viewerId),
      seenAt: row.seenAt,
      reactions: (row.reactions || []).map((reaction: any) => ({
        emoji: reaction.emoji, count: reaction.users?.length || 0,
        hasReacted: reaction.users?.some((id: any) => String(id) === viewerId) || false,
      })),
    };
  };
  // Only the author's own top-level history may settle a pending send.
  // Never include a client identifier in quotes or conversation previews.
  const history = (row: any) => {
    const message = format(row);
    if (message && row.tempId && idOf(row.sender) === viewerId) message.tempId = row.tempId;
    return message;
  };
  return { allowed, format, history };
}

export const chatPreview = (chat: any, view: Awaited<ReturnType<typeof messageView>>, unreadCount: number) => ({
  _id: chat._id, createdAt: chat.createdAt, updatedAt: chat.updatedAt, unreadCount,
  participants: chat.participants.map(publicPerson),
  lastMessage: String(chat.lastMessage?.chat) === String(chat._id) ? view.format(chat.lastMessage) : null,
});
