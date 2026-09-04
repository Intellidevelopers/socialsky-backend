import { Types } from 'mongoose';
import { chatRepository } from './chat.repository';
import { SendMessageDto, ChatQueryDto, MessageQueryDto, ReactToMessageDto } from './chat.types';
import { IMessage, IChat, IPopulatedChat, IPopulatedMessage, IPopulatedUser } from './chat.interface';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import * as authRepository from '../auth/auth.repository';
import { redisClient } from '../../config/redis';
import logger from '../../shared/logger';
import cloudinary from '../../config/cloudinary';
import { Chat, Message } from './chat.schema';
import { SocketService } from '../../shared/services/socket.service';

// In-memory online users fallback
const onlineUsersInMemory = new Map<string, string>();

export class ChatService {
  // ── Online Status (Redis + In-Memory) ─────────────────────────────────────

  async setUserOnline(userId: string, socketId: string) {
    // Update in-memory
    onlineUsersInMemory.set(userId, socketId);
    
    // Try Redis
    if (redisClient.isOpen) {
      try {
        await redisClient.hSet('online_users', userId, socketId);
      } catch (error) {
        logger.warn('Redis unavailable, online users stored in-memory only:', error);
      }
    }
    SocketService.emitToAll('user_online', { userId });
  }

  async setUserOffline(userId: string) {
    // Update in-memory
    onlineUsersInMemory.delete(userId);
    
    // Try Redis
    if (redisClient.isOpen) {
      try {
        await redisClient.hDel('online_users', userId);
      } catch (error) {
        logger.warn('Redis unavailable, online users in-memory only:', error);
      }
    }
    SocketService.emitToAll('user_offline', { userId });
  }

  async getOnlineUsers(userId: Types.ObjectId, limit = 50): Promise<any[]> {
    let userIds: string[] = [];
    const maxLimit = Math.min(Math.max(limit, 1), 100);
    
    // Try Redis first
    if (redisClient.isOpen) {
      try {
        userIds = await redisClient.hKeys('online_users');
      } catch (error) {
        logger.warn('Redis unavailable, using in-memory online users:', error);
        userIds = Array.from(onlineUsersInMemory.keys());
      }
    } else {
      userIds = Array.from(onlineUsersInMemory.keys());
    }
    
    if (userIds.length === 0) return [];
    
    // Bounded fetch: prevent pulling tens of thousands of users into memory
    const boundedUserIds = userIds.slice(0, maxLimit);
    const users = await authRepository.findUsersByIds(boundedUserIds);
    return users.map(user => ({
      _id: user._id,
      username: user.username,
      fullName: user.fullName,
      profilePhoto: user.profilePhoto,
    }));
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private formatMessage(msg: any, userId: Types.ObjectId): IPopulatedMessage {
    return {
      ...msg,
      reactions: (msg.reactions || []).map((r: any) => ({
        emoji: r.emoji,
        count: r.users?.length || 0,
        hasReacted: r.users?.map(String).includes(userId.toString()) || false,
      })),
    };
  }

  async getChatByRecipient(userId: Types.ObjectId, recipientId: string): Promise<any> {
    const recipientObjectId = new Types.ObjectId(recipientId);
    let chat = await chatRepository.findChatByParticipants([userId, recipientObjectId]);
    
    if (!chat) {
      const recipient = await authRepository.findUserById(recipientId);
      if (!recipient) throw new Error('Recipient not found');

      return {
        _id: null,
        participants: [
          { _id: userId },
          {
            _id: recipient._id,
            username: recipient.username,
            fullName: recipient.fullName,
            profilePhoto: recipient.profilePhoto,
          }
        ],
        unreadCount: 0,
        messages: [],
        isNewChat: true
      };
    }

    const unreadCount = await chatRepository.getUnreadCount(chat._id, userId);
    const populated = await Chat.findById(chat._id)
      .populate('participants', '_id username fullName profilePhoto')
      .populate({
        path: 'lastMessage',
        populate: { path: 'sender', select: '_id username fullName profilePhoto' },
      })
      .lean();

    return {
      ...populated,
      unreadCount,
    };
  }

  // ── Chat Operations ────────────────────────────────────────────────────────

  async getChats(userId: Types.ObjectId, query: ChatQueryDto) {
    const { chats, total } = await chatRepository.getChats(userId, query);
    
    // Batch lookup unread counts in a single aggregation query (no N+1 loop)
    const chatIds = chats.map((c: any) => c._id);
    const unreadMap = await chatRepository.getUnreadCountsByChatIds(chatIds, userId);

    const enrichedChats = chats.map((chat: any) => ({
      ...chat,
      unreadCount: unreadMap.get(chat._id.toString()) || 0,
    }));

    return {
      data: enrichedChats,
      pagination: {
        total,
        page: Number(query.page) || 1,
        limit: Number(query.limit) || 20,
      },
    };
  }

  async getMessages(chatId: string, userId: Types.ObjectId, query: MessageQueryDto) {
    if (!chatId || chatId === 'null' || chatId === 'undefined') {
      return {
        data: [],
        pagination: { total: 0, page: 1, limit: 50 }
      };
    }
    const chatObjectId = new Types.ObjectId(chatId);
    const { messages, total } = await chatRepository.getMessages(chatObjectId, userId, query);
    
    // Mark as read
    await chatRepository.markMessagesAsRead(chatObjectId, userId);

    // Notify participants about seen status
    const chat = await chatRepository.findChatById(chatObjectId);
    if (chat) {
      chat.participants.forEach(participantId => {
        if (participantId.toString() !== userId.toString()) {
          SocketService.emitToUser(participantId.toString(), 'messages_seen', {
            chatId: chat._id,
            seenBy: userId,
            seenAt: new Date()
          });
        }
      });
    }

    return {
      data: messages.map(m => this.formatMessage(m, userId)),
      pagination: {
        total,
        page: Number(query.page) || 1,
        limit: Number(query.limit) || 50,
      },
    };
  }

  async markMessageAsSeen(messageId: string, userId: Types.ObjectId) {
    const message = await chatRepository.markMessageAsSeen(new Types.ObjectId(messageId), userId);
    if (message) {
      const chat = await chatRepository.findChatById(message.chat);
      if (chat) {
        chat.participants.forEach(participantId => {
          if (participantId.toString() !== userId.toString()) {
            SocketService.emitToUser(participantId.toString(), 'message_seen', {
              messageId: message._id,
              chatId: message.chat,
              seenBy: userId,
              seenAt: message.seenAt
            });
          }
        });
      }
    }
    return message;
  }

  async sendMessage(
    userId: Types.ObjectId,
    dto: SendMessageDto,
    files?: Express.Multer.File[]
  ): Promise<IPopulatedMessage> {
    let { chatId, recipientId, text, replyToId, forwardFromMessageId, tempId } = dto;

    // Normalize empty strings or "null"/"undefined" strings from multipart/form-data
    if (chatId === 'null' || chatId === 'undefined' || chatId === '') chatId = undefined;
    if (recipientId === 'null' || recipientId === 'undefined' || recipientId === '') recipientId = undefined;
    if (replyToId === 'null' || replyToId === 'undefined' || replyToId === '') replyToId = undefined;
    if (forwardFromMessageId === 'null' || forwardFromMessageId === 'undefined' || forwardFromMessageId === '') forwardFromMessageId = undefined;
    if (tempId === 'null' || tempId === 'undefined' || tempId === '') tempId = undefined;

    let chat: IChat | null = null;

    // 1. Try to find chat by chatId if provided
    if (chatId) {
      chat = await chatRepository.findChatById(new Types.ObjectId(chatId));
    }

    // 2. If chat not found by chatId, or chatId not provided, try to find/create by recipientId
    if (!chat && recipientId) {
      const recipientObjectId = new Types.ObjectId(recipientId);
      chat = await chatRepository.findChatByParticipants([userId, recipientObjectId]);
      
      if (!chat) {
        chat = await chatRepository.createChat([userId, recipientObjectId]);
      }
      chatId = chat._id.toString();
    }

    if (!chat) throw new Error('Chat ID or recipient ID is required to send a message');

    const chatObjectId = chat._id;

    // 2. Handle media uploads
    const mediaItems: any[] = [];
    if (files && files.length > 0) {
      for (const file of files) {
        const isVideo = file.mimetype.startsWith('video');
        const uploadOptions = {
          folder: 'chats/media',
          resource_type: (isVideo ? 'video' : 'image') as 'video' | 'image',
        };

        const result: any = await new Promise((resolve, reject) => {
          cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
            if (error) reject(error);
            else resolve(result);
          }).end(file.buffer);
        });

        mediaItems.push({
          url: result.secure_url,
          mediaType: isVideo ? 'video' : 'image',
          thumbnail: isVideo ? result.secure_url.replace(/\.[^/.]+$/, ".jpg") : undefined,
          duration: result.duration,
        });
      }
    }

    // Handle forward
    let forwardFrom: any = undefined;
    if (forwardFromMessageId) {
      const originalMessage = await Message.findById(forwardFromMessageId).populate('sender');
      if (originalMessage) {
        forwardFrom = {
          user: originalMessage.sender._id,
          message: originalMessage._id,
        };
      }
    }

    // 3. Save message
    const messageData: Partial<IMessage> = {
      chat: chatObjectId,
      sender: userId,
      text: text,
      media: mediaItems,
      replyTo: replyToId ? new Types.ObjectId(replyToId) : undefined,
      forwardFrom: forwardFrom,
      reactions: [],
      readBy: [],
      isDeleted: false,
    };

    const message = await chatRepository.saveMessage(messageData);
    
    // Populate for response and socket
    const populated = await Message.findById(message._id)
      .populate('sender', '_id username fullName profilePhoto')
      .populate({
        path: 'replyTo',
        populate: { path: 'sender', select: '_id username fullName profilePhoto' },
      })
      .populate({
        path: 'forwardFrom.user',
        select: '_id username fullName profilePhoto',
      })
      .lean();

    const formatted = {
      ...this.formatMessage(populated, userId),
      tempId,
    };

    // 4. Socket real-time delivery
    chat.participants.forEach((participantId: Types.ObjectId) => {
      SocketService.emitToUser(participantId.toString(), 'new_message', formatted);
    });

    // 5. Push Notification to recipients
    const sender = await authRepository.findUserById(userId.toString());
    const recipients = chat.participants.filter((p: Types.ObjectId) => p.toString() !== userId.toString());

    for (const recipientId of recipients) {
      const recipient = await authRepository.findUserById(recipientId.toString());
      if (recipient?.pushToken) {
        const title = sender?.fullName || sender?.username || 'New Message';
        const body = text || (forwardFrom ? 'Forwarded a message' : mediaItems.length > 0 ? 'Sent an attachment' : 'New message');
        
        sendPushNotification(recipient.pushToken, title, body, {
          type: 'chat_message',
          chatId,
          messageId: message._id.toString(),
        }).catch(err => logger.error('[Chat] Push error:', err));
      }
    }

    return formatted;
  }

  async deleteMessage(messageId: string, userId: Types.ObjectId) {
    const success = await chatRepository.deleteMessage(new Types.ObjectId(messageId), userId);
    if (!success) throw new Error('Message not found or unauthorized');

    // Notify participants via socket
    const message = await Message.findById(messageId);
    if (message) {
      const chat = await Chat.findById(message.chat);
      chat?.participants.forEach((p: Types.ObjectId) => {
        SocketService.emitToUser(p.toString(), 'message_deleted', { messageId, chatId: message.chat });
      });
    }
    return { success: true };
  }

  async deleteMessageForMe(messageId: string, userId: Types.ObjectId) {
    const success = await chatRepository.deleteMessageForMe(new Types.ObjectId(messageId), userId);
    if (!success) throw new Error('Message not found');

    // No socket notification needed for "delete for me" usually, 
    // but if the client needs to know to remove it from UI:
    SocketService.emitToUser(userId.toString(), 'message_deleted_for_me', { messageId });

    return { success: true };
  }

  async editMessage(messageId: string, userId: Types.ObjectId, text: string) {
    if (!text) throw new Error('Message text is required');
    
    // First update the message
    await chatRepository.editMessage(new Types.ObjectId(messageId), userId, text);
    
    // Then re-fetch the fully populated message
    const populated = await Message.findById(messageId)
      .populate('sender', '_id username fullName profilePhoto')
      .populate({
        path: 'replyTo',
        populate: { path: 'sender', select: '_id username fullName profilePhoto' },
      })
      .populate({
        path: 'forwardFrom.user',
        select: '_id username fullName profilePhoto',
      })
      .lean();
      
    if (!populated) throw new Error('Message not found or unauthorized');

    const formatted = this.formatMessage(populated, userId);

    // Notify participants via socket
    const chat = await Chat.findById(populated.chat);
    chat?.participants.forEach((p: Types.ObjectId) => {
      SocketService.emitToUser(p.toString(), 'message_edited', formatted);
    });

    return formatted;
  }

  async reactToMessage(messageId: string, userId: Types.ObjectId, emoji: string) {
    if (!emoji) throw new Error('Emoji is required');
    
    await chatRepository.reactToMessage(new Types.ObjectId(messageId), userId, emoji);
    
    const populated = await Message.findById(messageId)
      .populate('sender', '_id username fullName profilePhoto')
      .populate({
        path: 'replyTo',
        populate: { path: 'sender', select: '_id username fullName profilePhoto' },
      })
      .populate({
        path: 'forwardFrom.user',
        select: '_id username fullName profilePhoto',
      })
      .lean();
      
    if (!populated) throw new Error('Message not found');

    const chat = await Chat.findById(populated.chat);
    chat?.participants.forEach((p: Types.ObjectId) => {
      // Skip the reactor — they already get the update via the HTTP response
      if (p.toString() === userId.toString()) return;

      const formattedForThisUser = this.formatMessage(populated, p);
      SocketService.emitToUser(p.toString(), 'message_reacted', { 
        messageId, 
        chatId: populated.chat,
        userId,
        reactions: formattedForThisUser.reactions
      });
    });

    const formatted = this.formatMessage(populated, userId);
    return formatted;
  }

  async markChatAsSeen(chatId: string, userId: Types.ObjectId) {
    const chatObjectId = new Types.ObjectId(chatId);
    await chatRepository.markMessagesAsRead(chatObjectId, userId);

    // Notify participants
    const chat = await chatRepository.findChatById(chatObjectId);
    if (chat) {
      chat.participants.forEach(participantId => {
        if (participantId.toString() !== userId.toString()) {
          SocketService.emitToUser(participantId.toString(), 'messages_seen', {
            chatId: chat._id,
            seenBy: userId,
            seenAt: new Date()
          });
        }
      });
    }
  }

  async deleteChat(chatId: string, userId: Types.ObjectId) {
    const success = await chatRepository.deleteChat(new Types.ObjectId(chatId), userId);
    if (!success) throw new Error('Chat not found or unauthorized');
    return { success: true };
  }
}

export const chatService = new ChatService();
