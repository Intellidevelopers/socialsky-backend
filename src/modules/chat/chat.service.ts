import { contactAccess, hasConsent, resolveDirectChat } from './message-requests';
import { User } from '../auth/auth.schema';
import { createReadStream } from 'node:fs';
import { messageView, chatPreview } from './message-view';
import { canMessage, filterPeople, idOf } from '../../shared/services/audience.service';
import { NotFoundError } from '../../shared/errors/app-error';
import { Types } from 'mongoose';
import { chatRepository } from './chat.repository';
import { SendMessageDto, ChatQueryDto, MessageQueryDto, ReactToMessageDto } from './chat.types';
import { IMessage, IChat, IPopulatedChat, IPopulatedMessage, IPopulatedUser } from './chat.interface';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import * as authRepository from '../auth/auth.repository';
import logger from '../../shared/logger';
import cloudinary from '../../config/cloudinary';
import { Chat, Message } from './chat.schema';
import { SocketService } from '../../shared/services/socket.service';

const ONLINE_TTL_SECONDS = 3 * 60;

interface InMemoryOnlineEntry {
  socketId: string;
  lastSeen: number;
}

const onlineUsersInMemory = new Map<string, InMemoryOnlineEntry>();

const sweepInMemoryOrphans = () => {
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const [uid, entry] of onlineUsersInMemory) {
    if (entry.lastSeen < cutoff) {
      onlineUsersInMemory.delete(uid);
    }
  }
};

async function assertChat(userId: Types.ObjectId, chatId: string) {
  const chat = Types.ObjectId.isValid(chatId) && await Chat.findOne({
    _id: chatId, participants: userId, isDeleted: false,
  }).select('participants deletedFor requestState lastMessage').lean();
  if (!chat || chat.participants.length !== 2 || !await hasConsent(chat)) throw new NotFoundError('Chat unavailable');
  const peer = chat.participants.find(p => String(p) !== String(userId));
  if (!peer || !(await canMessage(String(userId), String(peer)))) throw new NotFoundError('Chat unavailable');
  return chat;
}

async function assertMessage(userId: Types.ObjectId, id: string, chatId?: string) {
  const row = Types.ObjectId.isValid(id) && await Message.findById(id).select('chat isDeleted deletedFor metadata').lean();
  if (!row || row.isDeleted || row.deletedFor?.some(p => String(p) === String(userId)) ||
      (chatId && String(row.chat) !== chatId)) throw new NotFoundError('Message unavailable');
  await assertChat(userId, String(row.chat));
  if (!(await messageView(userId, [row])).allowed(row)) throw new NotFoundError('Message unavailable');
}

export class ChatService {
  // An Inbox page can omit the thread targeted by an older notification.
  // Resolve only the approved peer before loading messages or marking read.
  async getChatPeer(userId: Types.ObjectId, chatId: string) {
    const chat = await assertChat(userId, chatId);
    if (chat.deletedFor?.some(id => String(id) === String(userId))) {
      throw new NotFoundError('Chat unavailable');
    }
    const peerId = chat.participants.find(id => String(id) !== String(userId));
    const peer = await User.findById(peerId).select('_id username fullName profilePhoto').lean();
    if (!peer) throw new NotFoundError('Chat unavailable');
    return peer;
  }

  // ── Online Status (Socket process memory) ─────────────────────────────────

  async setUserOnline(userId: string, socketId: string) {
    const now = Date.now();
    onlineUsersInMemory.set(userId, { socketId, lastSeen: now });
  }

  async touchUserOnline(userId: string) {
    const entry = onlineUsersInMemory.get(userId);
    if (entry) {
      entry.lastSeen = Date.now();
    }

  }

  async setUserOffline(userId: string) {
    onlineUsersInMemory.delete(userId);
  }

  async isUserOnline(userId: string): Promise<boolean> {
    sweepInMemoryOrphans();
    const inMemory = onlineUsersInMemory.get(userId);
    return Boolean(inMemory);
  }

  async getOnlineUsers(userId: Types.ObjectId, limit = 50): Promise<any[]> {
    sweepInMemoryOrphans();
    let userIds: string[] = [];
    const maxLimit = Math.min(Math.max(limit, 1), 100);

    userIds = Array.from(onlineUsersInMemory.keys());

    if (userIds.length === 0) return [];

    const boundedUserIds = userIds.slice(0, maxLimit);
    const users = await authRepository.findUsersByIds(boundedUserIds);
    return (await filterPeople(String(userId), users)).map(user => ({
      _id: user._id,
      username: user.username,
      fullName: user.fullName,
      profilePhoto: user.profilePhoto,
    }));
  }

  async getOnlineStatuses(userIds: string[]): Promise<Map<string, boolean>> {
    sweepInMemoryOrphans();
    const result = new Map<string, boolean>();

    for (const uid of userIds) {
      result.set(uid, onlineUsersInMemory.has(uid));
    }
    return result;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  async getChatByRecipient(userId: Types.ObjectId, recipientId: string): Promise<any> {
    if (!(await canMessage(String(userId), recipientId))) throw new NotFoundError('Chat unavailable');
    const recipientObjectId = new Types.ObjectId(recipientId);
    const chat = await chatRepository.findChatByParticipants([userId, recipientObjectId]);
    const access = await contactAccess(userId, recipientObjectId, chat);
    
    if (access !== 'open' || !chat || !await hasConsent(chat) || chat.deletedFor.some(id => String(id) === String(userId))) {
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
        access,
        isNewChat: true
      };
    }

    const unreadCount = await chatRepository.getUnreadCount(chat._id, userId);
    const populated = await Chat.findById(chat._id)
      .populate('participants', '_id username fullName profilePhoto')
      .populate({
        path: 'lastMessage',
        match: { isDeleted: false, deletedFor: { $ne: userId } },
        populate: { path: 'sender', select: '_id username fullName profilePhoto' },
      })
      .lean();

    if (!populated) throw new NotFoundError('Chat unavailable');
    return chatPreview(populated, await messageView(userId, [populated.lastMessage]), unreadCount);
  }

  // ── Chat Operations ────────────────────────────────────────────────────────

  async getChats(userId: Types.ObjectId, query: ChatQueryDto) {
    const { chats: rows, pageInfo } = await chatRepository.getChats(userId, query);
    const chats = await filterPeople(String(userId), rows, row =>
      idOf(row.participants.find((person: any) => idOf(person) !== String(userId))));
    
    // Batch lookup unread counts in a single aggregation query (no N+1 loop)
    const chatIds = chats.map((c: any) => c._id);
    const [unreadMap, view] = await Promise.all([
      chatRepository.getUnreadCountsByChatIds(chatIds, userId),
      messageView(userId, chats.map(chat => chat.lastMessage)),
    ]);
    const enrichedChats = chats.map(chat => chatPreview(chat, view, unreadMap.get(String(chat._id)) || 0));
    const page = Number(query.page) || 1;
    const totalForCompatibility = enrichedChats.length + (pageInfo.hasNextPage ? 1 : 0);

    return {
      data: enrichedChats,
      pagination: {
        total: totalForCompatibility,
        page,
        limit: pageInfo.limit,
        totalPages: pageInfo.hasNextPage ? page + 1 : page,
        hasNextPage: pageInfo.hasNextPage,
        hasPrevPage: pageInfo.hasPrevPage || page > 1,
        cursor: query.cursor || null,
        nextCursor: pageInfo.nextCursor,
      },
    };
  }

  async getMessages(chatId: string, userId: Types.ObjectId, query: MessageQueryDto) {
    if (!chatId || chatId === 'null' || chatId === 'undefined') {
      return {
        data: [],
        pagination: { total: 0, page: 1, limit: 50, totalPages: 0, hasNextPage: false, hasPrevPage: false, cursor: null, nextCursor: null }
      };
    }
    const chatObjectId = new Types.ObjectId(chatId);
    await assertChat(userId, chatId);
    const { messages, pageInfo } = await chatRepository.getMessages(chatObjectId, userId, query);
    
    const view = await messageView(userId, messages);
    const accessible = messages.filter(view.allowed);
    // Mark as read
    const receipts = !!await User.exists({ _id: userId, 'privacy.readReceipts': { $ne: false } });
    await chatRepository.markMessagesAsRead(chatObjectId, userId, receipts, accessible.map(row => row._id));

    // Notify participants about seen status
    const chat = await chatRepository.findChatById(chatObjectId);
    if (receipts && chat && accessible.some(row => String(row.sender?._id) !== String(userId))) {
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

    const page = Number(query.page) || 1;
    const totalForCompatibility = accessible.length + (pageInfo.hasNextPage ? 1 : 0);

    return {
      data: accessible.map(view.history).filter(Boolean),
      pagination: {
        total: totalForCompatibility,
        page,
        limit: pageInfo.limit,
        totalPages: pageInfo.hasNextPage ? page + 1 : page,
        hasNextPage: pageInfo.hasNextPage,
        hasPrevPage: pageInfo.hasPrevPage || page > 1,
        cursor: query.cursor || null,
        nextCursor: pageInfo.nextCursor,
      },
    };
  }

  async markMessageAsSeen(messageId: string, userId: Types.ObjectId) {
    await assertMessage(userId, messageId);
    const receipts = !!await User.exists({ _id: userId, 'privacy.readReceipts': { $ne: false } });
    const message = await chatRepository.markMessageAsSeen(new Types.ObjectId(messageId), userId, receipts);
    if (receipts && message) {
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
    return message ? (await messageView(userId, [message])).format(message) : null;
  }

  async sendMessage(
    userId: Types.ObjectId,
    dto: SendMessageDto,
    files?: Express.Multer.File[]
  ): Promise<IPopulatedMessage> {
    let { chatId, recipientId, text, replyToId, forwardFromMessageId, tempId, metadata } = dto;

    // Normalize empty strings or "null"/"undefined" strings from multipart/form-data
    if (chatId === 'null' || chatId === 'undefined' || chatId === '') chatId = undefined;
    if (recipientId === 'null' || recipientId === 'undefined' || recipientId === '') recipientId = undefined;
    if (replyToId === 'null' || replyToId === 'undefined' || replyToId === '') replyToId = undefined;
    if (forwardFromMessageId === 'null' || forwardFromMessageId === 'undefined' || forwardFromMessageId === '') forwardFromMessageId = undefined;
    if (tempId === 'null' || tempId === 'undefined' || tempId === '') tempId = undefined;
    const parsedMetadata = typeof metadata === 'string' ? JSON.parse(metadata) : metadata;

    let chat: IChat | null = null;

    // 1. Try to find chat by chatId if provided
    if (chatId) {
      await assertChat(userId, chatId);
      chat = await chatRepository.findChatById(new Types.ObjectId(chatId));
    }

    // 2. If chat not found by chatId, or chatId not provided, try to find/create by recipientId
    if (!chat && recipientId) {
      chat = await resolveDirectChat(userId, new Types.ObjectId(recipientId));
      chatId = chat._id.toString();
    }

    if (!chat) throw new Error('Chat ID or recipient ID is required to send a message');

    const chatObjectId = chat._id;
    if (parsedMetadata) {
      const draft = { metadata: parsedMetadata };
      for (const participant of chat.participants) {
        if (!(await messageView(participant, [draft])).allowed(draft)) throw new NotFoundError('Shared item unavailable');
      }
    }

    if (replyToId) await assertMessage(userId, String(replyToId), String(chatObjectId));
    if (forwardFromMessageId) await assertMessage(userId, String(forwardFromMessageId));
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
          const target = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
            if (error) reject(error);
            else resolve(result);
          });
          createReadStream(file.path).on("error", reject).pipe(target);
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
      const originalMessage = await Message.findById(forwardFromMessageId).select('sender');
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
      // Allow only the sending account to reconcile an optimistic row
      // when a different API process handles its socket.
      tempId: typeof tempId === 'string' && tempId.length <= 128 ? tempId : undefined,
      sender: userId,
      text: text,
      metadata: parsedMetadata,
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

    const mine = (await messageView(userId, [populated])).format(populated);
    if (!mine) throw new NotFoundError('Message unavailable');
    const formatted = { ...mine, tempId };

    // Each party has its own quote, target and read-receipt permissions.
    for (const participant of chat.participants) {
      const payload = String(participant) === String(userId) ? formatted
        : (await messageView(participant, [populated])).format(populated);
      if (payload) SocketService.emitToUser(String(participant), 'new_message', payload);
    }

    // 5. Push Notification to recipients
    const sender = await authRepository.findUserById(userId.toString());
    const recipients = chat.participants.filter((p: Types.ObjectId) => p.toString() !== userId.toString());

    for (const recipientId of recipients) {
      const recipient = await authRepository.findUserById(recipientId.toString());
      if (recipient?.pushToken) {
        const isStoryInteraction = parsedMetadata?.shareType === 'story';
        const storyAction = parsedMetadata?.storyAction;
        const title = sender?.fullName || sender?.username || 'New Message';
        const body = isStoryInteraction
          ? storyAction === 'like'
            ? `${sender?.fullName || sender?.username || 'Someone'} liked your story ❤️`
            : `${sender?.fullName || sender?.username || 'Someone'} replied to your story${text ? `: ${text}` : ''}`
          : text || (forwardFrom ? 'Forwarded a message' : mediaItems.length > 0 ? 'Sent an attachment' : 'New message');
        
        sendPushNotification(recipient.pushToken, title, body, {
          type: isStoryInteraction ? (storyAction === 'like' ? 'story_like' : 'story_reply') : 'chat_message',
          chatId,
          messageId: message._id.toString(),
          recipientId: String(recipientId), senderId: String(userId),
          storyId: isStoryInteraction ? parsedMetadata.shareTargetId : undefined,
        }).catch(err => logger.error('[Chat] Push error:', err));
      }
    }

    return formatted;
  }

  async deleteMessage(messageId: string, userId: Types.ObjectId) {
    await assertMessage(userId, messageId);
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
    await assertMessage(userId, messageId);
    const success = await chatRepository.deleteMessageForMe(new Types.ObjectId(messageId), userId);
    if (!success) throw new Error('Message not found');

    // No socket notification needed for "delete for me" usually, 
    // but if the client needs to know to remove it from UI:
    SocketService.emitToUser(userId.toString(), 'message_deleted_for_me', { messageId });

    return { success: true };
  }

  async editMessage(messageId: string, userId: Types.ObjectId, text: string) {
    await assertMessage(userId, messageId);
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

    const formatted = (await messageView(userId, [populated])).format(populated);
    if (!formatted) throw new NotFoundError('Message unavailable');
    const chat = await Chat.findById(populated.chat);
    for (const participant of chat?.participants || []) {
      const payload = String(participant) === String(userId) ? formatted
        : (await messageView(participant, [populated])).format(populated);
      if (payload) SocketService.emitToUser(String(participant), 'message_edited', payload);
    }
    return formatted;
  }

  async reactToMessage(messageId: string, userId: Types.ObjectId, emoji: string) {
    await assertMessage(userId, messageId);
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
    for (const participant of chat?.participants || []) {
      if (String(participant) === String(userId)) continue;
      const peer = (await messageView(participant, [populated])).format(populated);
      if (peer) SocketService.emitToUser(String(participant), 'message_reacted', {
        messageId, chatId: populated.chat, userId, reactions: peer.reactions,
      });
    }
    return (await messageView(userId, [populated])).format(populated);
  }

  async markChatAsSeen(chatId: string, userId: Types.ObjectId) {
    await assertChat(userId, chatId);
    const chatObjectId = new Types.ObjectId(chatId);
    const receipts = !!await User.exists({ _id: userId, 'privacy.readReceipts': { $ne: false } });
    const unread = await Message.find({
      chat: chatObjectId, sender: { $ne: userId }, readBy: { $ne: userId }, deletedFor: { $ne: userId }, isDeleted: false,
    }).select('metadata').lean();
    const view = await messageView(userId, unread);
    const visible = unread.filter(view.allowed);
    if (!visible.length) return;
    await chatRepository.markMessagesAsRead(chatObjectId, userId, receipts, visible.map(row => row._id));

    // Notify participants
    const chat = await chatRepository.findChatById(chatObjectId);
    if (receipts && chat) {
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
    await assertChat(userId, chatId);
    const success = await chatRepository.deleteChat(new Types.ObjectId(chatId), userId);
    if (!success) throw new Error('Chat not found or unauthorized');
    return { success: true };
  }
}

export const chatService = new ChatService();
