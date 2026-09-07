import { Types } from 'mongoose';
import { chatRepository } from '../chat/chat.repository';
import { shareRepository } from './share.repository';
import Post from '../posts/posts.schema';
import { User } from '../auth/auth.schema';
import { env } from '../../config/env';
import { Message, Chat } from '../chat/chat.schema';
import { SocketService } from '../../shared/services/socket.service';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import logger from '../../shared/logger';
import { redisClient } from '../../config/redis';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';

export class ShareService {
  async getSuggestedChats(userId: Types.ObjectId) {
    const { chats } = await chatRepository.getChats(userId, { page: 1, limit: 20 });
    
    return chats.map(chat => {
      const recipient = chat.participants.find(
        (p: any) => p._id.toString() !== userId.toString()
      );
      return {
        chatId: chat._id,
        recipient,
      };
    });
  }

  async shareToChat(
    userId: Types.ObjectId,
    data: {
      type: 'post' | 'reel' | 'profile';
      targetId: string;
      chatIds: string[];
      message?: string;
    }
  ) {
    const { type, targetId, chatIds, message } = data;
    const targetObjectId = new Types.ObjectId(targetId);

    let shareContent: any = {};
    if (type === 'post' || type === 'reel') {
      const post = await Post.findById(targetObjectId).lean();
      if (!post) throw new Error(`${type} not found`);
      shareContent = {
        id: post._id,
        thumbnail: post.mediaThumbnail || (post.mediaType === 'image' ? post.mediaUrl : null),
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
        if (!chat) continue;

        const recipientId = chat.participants.find(p => p.toString() !== userId.toString());
        if (!recipientId) continue;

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
          message,
        });

        // Socket emission
        const populatedMsg = await Message.findById(newMessage._id)
          .populate('sender', '_id username fullName profilePhoto')
          .lean();

        chat.participants.forEach(p => {
          SocketService.emitToUser(p.toString(), 'new_message', populatedMsg);
        });

        // Push notification
        const recipient = await User.findById(recipientId);
        const sender = await User.findById(userId);
        if (recipient?.pushToken) {
          sendPushNotification(recipient.pushToken,
            `${sender?.fullName || 'Someone'} shared a ${type}`,
            message || `Check out this ${type}`,
            { type: 'share', targetId, shareType: type, chatId: chat._id.toString() }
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

  generateDeepLink(type: 'post' | 'reel' | 'profile', id: string, userId?: string) {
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

    if (userId && (type === 'post' || type === 'reel')) {
      const dedupKey = `share:gen:${type}:${id}:${userId}`;
      (async () => {
        try {
          if (redisClient.isOpen) {
            const wasSet = await redisClient.set(dedupKey, '1', { NX: true, EX: 3600 });
            if (wasSet) {
              await Post.findByIdAndUpdate(new Types.ObjectId(id), { $inc: { sharesCount: 1 } });
              await cacheService.del([cacheKeys.stats(id)]);
            }
          }
        } catch (err) {
          logger.error(`Failed to track deep link share count for ${type} ${id}:`, err);
        }
      })();
    }

    return `${baseUrl}${path}`;
  }
}

export const shareService = new ShareService();