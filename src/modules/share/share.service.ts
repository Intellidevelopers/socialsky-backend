import { hasConsent } from '../chat/message-requests';
import { canMessage, idOf, filterPeople, requireVisiblePost, visibleAuthorIds } from '../../shared/services/audience.service';
import mongoose, { Schema, Types } from 'mongoose';
import { chatRepository } from '../chat/chat.repository';
import { shareRepository } from './share.repository';
import Post from '../posts/posts.schema';
import { User } from '../auth/auth.schema';
import { env } from '../../config/env';
import { messageView } from '../chat/message-view';
import { Message, Chat } from '../chat/chat.schema';
import { Follow } from '../follow/follow.schema';
import { SocketService } from '../../shared/services/socket.service';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import logger from '../../shared/logger';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';
import { buildMediaContract } from '../posts/media-contract';

type ShareType = 'post' | 'reel' | 'profile';
type ShareChannel = 'chat' | 'copy_link' | 'external';

type ShareDedupeRecord = {
  key: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const ShareDedupeSchema = new Schema<ShareDedupeRecord>(
  {
    key: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

ShareDedupeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const ShareDedupe = mongoose.models.ShareDedupe
  || mongoose.model<ShareDedupeRecord>('ShareDedupe', ShareDedupeSchema);

const isDuplicateKeyError = (error: unknown) => (
  typeof error === 'object'
  && error !== null
  && 'code' in error
  && Number((error as { code?: unknown }).code) === 11000
);

export class ShareService {
  async getSuggestedChats(userId: Types.ObjectId) {
    const limit = 10;
    const { chats } = await chatRepository.getChats(userId, { page: 1, limit });
    const suggestions: Array<{ chatId: string | null; recipient: any }> = chats.map(chat => {
      const recipient = chat.participants.find(
        (p: any) => p._id.toString() !== userId.toString()
      );
      return {
        chatId: chat._id.toString(),
        recipient,
      };
    }).filter((suggestion: any) => suggestion.recipient);

    if (suggestions.length >= limit) return filterPeople(String(userId), suggestions, item => idOf(item.recipient));

    const selectedRecipientIds = new Set(suggestions.map((item: any) => item.recipient._id.toString()));
    const followRows = await Follow.find({
      $or: [{ follower: userId }, { following: userId }],
    }).select('follower following').lean();
    const connectionIds = followRows
      .map((row: any) => row.follower.toString() === userId.toString() ? row.following : row.follower)
      .filter((id: Types.ObjectId) => !selectedRecipientIds.has(id.toString()));

    const needed = limit - suggestions.length;
    const connectedUsers = connectionIds.length > 0
      ? await User.find({
          _id: { $in: connectionIds },
          'privacy.profileDiscovery': { $ne: false },
        })
          .select('_id username fullName profilePhoto')
          .sort({ updatedAt: -1, _id: -1 })
          .limit(needed)
          .lean()
      : [];

    for (const recipient of connectedUsers) {
      selectedRecipientIds.add(recipient._id.toString());
      suggestions.push({ chatId: null, recipient });
    }

    if (suggestions.length < limit) {
      const discoveryUsers = await User.find({
        _id: { $nin: [userId.toString(), ...selectedRecipientIds].map((id) => new Types.ObjectId(id)) },
        'privacy.profileDiscovery': { $ne: false },
      })
        .select('_id username fullName profilePhoto')
        .sort({ updatedAt: -1, _id: -1 })
        .limit(limit - suggestions.length)
        .lean();

      for (const recipient of discoveryUsers) {
        suggestions.push({ chatId: null, recipient });
      }
    }

    return filterPeople(String(userId), suggestions.slice(0, limit), item => idOf(item.recipient));
  }

  async shareToChat(
    userId: Types.ObjectId,
    data: {
      type: ShareType;
      targetId: string;
      chatIds: string[];
      message?: string;
    }
  ) {
    const { type, targetId, chatIds, message } = data;
    const targetObjectId = new Types.ObjectId(targetId);

    await this.assertShareTarget(type, targetObjectId, userId);
    let shareContent: any = {};
    if (type === 'post' || type === 'reel') {
      const post = await Post.findById(targetObjectId).lean();
      if (!post) throw new Error(`${type} not found`);
      const mediaAsset = buildMediaContract(post);
      shareContent = {
        id: post._id,
        thumbnail: mediaAsset.thumbnailUrl,
        type: post.isReel ? 'reel' : 'post',
        text: post.text,
      };
    } else if (type === 'profile') {
      const user = await User.findById(targetObjectId).lean();
      if (!user) throw new Error('User not found');
      shareContent = {
        id: user._id,
        thumbnail: user.profilePhoto,
        type: 'profile',
        username: user.username,
      };
    }

    const results = [];

    for (const chatId of chatIds) {
      try {
        const chat = await Chat.findById(chatId);
        if (!chat || chat.isDeleted || chat.participants.length !== 2 || !await hasConsent(chat) || !chat.participants.some(p => String(p) === String(userId))) continue;

        const recipientId = chat.participants.find(p => p.toString() !== userId.toString());
        if (!recipientId || !(await canMessage(String(userId), String(recipientId)))) continue;
        await this.assertShareTarget(type, targetObjectId, recipientId);

        // Create message in chat
        const newMessage = new Message({
          chat: chat._id,
          sender: userId,
          text: message || `Shared a ${type}`,
          media: shareContent.thumbnail ? [{
            url: shareContent.thumbnail,
            mediaType: type === 'profile' || type === 'post' && !shareContent.isReel ? 'image' : 'video',
          }] : [],
          // We can add metadata for custom rendering in mobile
          metadata: {
            shareType: type,
            shareTargetId: targetId,
          }
        });

        await newMessage.save();

        // Update chat last message
        await Chat.findByIdAndUpdate(chat._id, {
          $set: { lastMessage: newMessage._id, updatedAt: new Date() }
        });

        // Track share
        await shareRepository.create({
          sender: userId,
          recipient: recipientId,
          chat: chat._id,
          type,
          targetId: targetObjectId,
          channel: 'chat',
          status: 'completed',
          completedAt: new Date(),
          message,
        });

        // Socket emission
        const populatedMsg = await Message.findById(newMessage._id)
          .populate('sender', '_id username fullName profilePhoto')
          .lean();

        for (const participant of chat.participants) {
          const preview = (await messageView(participant, [populatedMsg])).format(populatedMsg);
          if (preview) SocketService.emitToUser(String(participant), 'new_message', preview);
        }

        // Push notification
        const recipient = await User.findById(recipientId);
        const sender = await User.findById(userId);
        if (recipient?.pushToken) {
          sendPushNotification(recipient.pushToken,
            `${sender?.fullName || 'Someone'} shared a ${type}`,
            message || `Check out this ${type}`,
            { type: 'share', messageId: String(newMessage._id), recipientId: String(recipientId), senderId: String(userId), postId: type === 'profile' ? undefined : targetId, targetId, shareType: type, chatId: chat._id.toString() }
          ).catch(e => logger.error('Share push error:', e));
        }

        results.push({ chatId, success: true });
      } catch (err) {
        logger.error(`Failed to share to chat ${chatId}:`, err);
        results.push({ chatId, success: false, error: err instanceof Error ? err.message : 'Unknown error' });
      }
    }

    if (type === 'post' || type === 'reel') {
      const successfulShares = results.filter(r => r.success).length;
      if (successfulShares > 0) {
        try {
          await Post.findByIdAndUpdate(targetObjectId, {
            $inc: { sharesCount: successfulShares }
          });
          await cacheService.del([cacheKeys.stats(targetId)]);
        } catch (err) {
          logger.error(`Failed to increment sharesCount for ${type} ${targetId}:`, err);
        }
      }
    }

    return results;
  }

  async trackIntent(
    userId: Types.ObjectId,
    data: { type: ShareType; targetId: string; channel?: ShareChannel }
  ) {
    const targetObjectId = new Types.ObjectId(data.targetId);
    await this.assertShareTarget(data.type, targetObjectId, userId);

    const share = await shareRepository.create({
      sender: userId,
      type: data.type,
      targetId: targetObjectId,
      channel: data.channel || 'external',
      status: 'intent',
    });

    return {
      shareId: share._id,
      counted: false,
    };
  }

  async trackCompleted(
    userId: Types.ObjectId,
    data: { type: ShareType; targetId: string; channel?: ShareChannel }
  ) {
    const targetObjectId = new Types.ObjectId(data.targetId);
    await this.assertShareTarget(data.type, targetObjectId, userId);

    const channel = data.channel || 'external';
    const share = await shareRepository.create({
      sender: userId,
      type: data.type,
      targetId: targetObjectId,
      channel,
      status: 'completed',
      completedAt: new Date(),
    });

    const counted = await this.incrementShareCountIfNeeded(userId, data.type, targetObjectId, channel);

    return {
      shareId: share._id,
      counted,
    };
  }

  generateDeepLink(type: ShareType, id: string) {
    const baseUrl = env.FRONTEND_URL || 'https://socialskyapp.vercel.app';
    let path = '';

    switch (type) {
      case 'post':
        path = `/post/${id}`;
        break;
      case 'reel':
        path = `/reel/${id}`;
        break;
      case 'profile':
        path = `/u/${id}`;
        break;
    }

    return `${baseUrl}${path}`;
  }

  private async assertShareTarget(type: ShareType, targetId: Types.ObjectId, viewer: Types.ObjectId) {
    if (type === 'post' || type === 'reel') return requireVisiblePost(String(viewer), String(targetId));
    if (!(await visibleAuthorIds(String(viewer), [String(targetId)])).has(String(targetId))) {
      throw new Error('User unavailable');
    }
  }

  private async incrementShareCountIfNeeded(
    userId: Types.ObjectId,
    type: ShareType,
    targetId: Types.ObjectId,
    channel: ShareChannel
  ): Promise<boolean> {
    if (type !== 'post' && type !== 'reel') return false;

    const dedupeKey = `share:completed:${type}:${targetId.toString()}:${userId.toString()}:${channel}`;
    try {
      await ShareDedupe.create({
        key: dedupeKey,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      logger.warn(`Share count dedupe failed for ${type} ${targetId.toString()}:`, error);
    }

    await Post.findOneAndUpdate(
      { _id: targetId, isDeleted: false },
      { $inc: { sharesCount: 1 } }
    );
    await cacheService.del([cacheKeys.stats(targetId.toString())]);
    return true;
  }
}

export const shareService = new ShareService();
