import mongoose, { ClientSession, Types } from 'mongoose';
import { env } from '../../config/env';
import { NotFoundError } from '../../shared/errors/app-error';
import { messageView } from './message-view';
import { Chat, Message } from './chat.schema';
import { IChat, IMessage } from './chat.interface';
import { ChatQueryDto, MessageQueryDto } from './chat.types';
import {
  buildDescendingKeysetFilter,
  decodeKeysetCursor,
  encodeKeysetCursor,
} from '../../shared/pagination/keyset-cursor';

const USER_SELECT = '_id username fullName profilePhoto';

export class ChatRepository {
  async findChatById(chatId: Types.ObjectId): Promise<IChat | null> {
    return Chat.findOne({ _id: chatId, isDeleted: false });
  }

  async findChatByParticipants(participants: Types.ObjectId[]): Promise<IChat | null> {
    return Chat.findOne({
      participants: { $all: participants, $size: participants.length },
      isDeleted: false,
    }).sort({ pairKey: -1, lastMessage: -1, _id: -1 });
  }

  async getChats(userId: Types.ObjectId, query: ChatQueryDto) {
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 50);
    const cursor = decodeKeysetCursor(query.cursor);
    const filter = {
      participants: userId,
      requestState: { $in: [null, 'accepted'] as const },
      isDeleted: false,
      deletedFor: { $ne: userId },
      ...buildDescendingKeysetFilter('updatedAt', cursor),
    };

    const rows = await Chat.find(filter)
      .populate('participants', USER_SELECT)
      .populate({
        path: 'lastMessage',
        match: { isDeleted: false, deletedFor: { $ne: userId } },
        populate: { path: 'sender', select: USER_SELECT },
      })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const hasNextPage = rows.length > limit;
    const chats = rows.slice(0, limit);

    // Bound each per-chat seek to the first visible message, using the same
    // compound index as message pages. One aggregation plus one sender batch.
    const missing = chats.filter(chat => !chat.lastMessage).map(chat => chat._id);
    const fallback = missing.length ? await Chat.aggregate([
      { $match: { _id: { $in: missing }, participants: userId, isDeleted: false, deletedFor: { $ne: userId } } },
      { $lookup: {
        from: Message.collection.name, localField: '_id', foreignField: 'chat', as: 'latest',
        pipeline: [
          { $match: { isDeleted: false, deletedFor: { $ne: userId } } },
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: 1 },
        ],
      } },
      { $unwind: '$latest' },
      { $replaceWith: '$latest' },
    ]) : [];
    if (fallback.length) {
      await Message.populate(fallback, { path: 'sender', select: USER_SELECT, options: { lean: true } });
    }
    const byChat = new Map(fallback.map(row => [String(row.chat), row]));
    const enrichedChats = chats.map((chat: any) => chat.lastMessage ? chat
      : { ...chat, lastMessage: byChat.get(String(chat._id)) || null });

    const nextCursor = hasNextPage && chats.length > 0
      ? encodeKeysetCursor(chats[chats.length - 1], 'updatedAt')
      : null;

    return { chats: enrichedChats.filter(chat => chat.lastMessage || chat.requestState === 'accepted'), pageInfo: { limit, nextCursor, hasNextPage, hasPrevPage: !!cursor } };
  }

  async getMessages(chatId: Types.ObjectId, userId: Types.ObjectId, query: MessageQueryDto) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 100);
    const cursor = decodeKeysetCursor(query.cursor);
    const filter = {
      chat: chatId,
      isDeleted: false,
      deletedFor: { $ne: userId },
      ...buildDescendingKeysetFilter('createdAt', cursor),
    };

    const rows = await Message.find(filter)
      .select('+tempId')
      .populate('sender', USER_SELECT)
      .populate({
        path: 'replyTo',
        match: { isDeleted: false, deletedFor: { $ne: userId } },
        populate: { path: 'sender', select: USER_SELECT },
      })
      .populate({
        path: 'forwardFrom.user',
        select: USER_SELECT,
      })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const hasNextPage = rows.length > limit;
    const messages = rows.slice(0, limit);

    const nextCursor = hasNextPage && messages.length > 0
      ? encodeKeysetCursor(messages[messages.length - 1], 'createdAt')
      : null;

    return { messages, pageInfo: { limit, nextCursor, hasNextPage, hasPrevPage: !!cursor } };
  }

  async saveMessage(data: Partial<IMessage>): Promise<IMessage> {
    const write = async (session?: ClientSession) => {
      const message = new Message(data);
      await message.save({ session });
      const chat = await Chat.findOneAndUpdate(
        { _id: data.chat, isDeleted: false },
        { $set: { lastMessage: message._id, updatedAt: new Date(), deletedFor: [] } },
        { session, projection: { _id: 1 } },
      );
      if (!chat) throw new NotFoundError('Chat unavailable');
      return message;
    };
    // A stream reader must never see a half-written send, including the
    // previous deletedFor list. Only the opt-in path requires transactions.
    return env.SOCKET.COMMITTED_RELAY ? mongoose.connection.transaction(write) : write();
  }

  async deleteMessage(messageId: Types.ObjectId, userId: Types.ObjectId): Promise<boolean> {
    const result = await Message.updateOne(
      { _id: messageId, sender: userId },
      { $set: { isDeleted: true } }
    );

    if (result.modifiedCount > 0) {
      await this.updateLastMessage(messageId);
    }

    return result.modifiedCount > 0;
  }

  async deleteMessageForMe(messageId: Types.ObjectId, userId: Types.ObjectId): Promise<boolean> {
    const result = await Message.updateOne(
      { _id: messageId },
      { $addToSet: { deletedFor: userId } }
    );

    if (result.modifiedCount > 0) {
      await this.updateLastMessage(messageId);
    }

    return result.modifiedCount > 0;
  }

  async editMessage(messageId: Types.ObjectId, userId: Types.ObjectId, newText: string): Promise<IMessage | null> {
    const message = await Message.findOneAndUpdate(
      { _id: messageId, sender: userId, isDeleted: false },
      { $set: { text: newText, isEdited: true } },
      { returnDocument: 'after' }
    ).populate('sender', USER_SELECT);

    if (message) {
      // If this was the last message, the chat's updatedAt will change automatically
      // because we're just updating the message text, but let's touch the chat
      await Chat.findByIdAndUpdate(message.chat, { $set: { updatedAt: new Date() } });
    }

    return message;
  }

  private async updateLastMessage(messageId: Types.ObjectId): Promise<void> {
    const message = await Message.findById(messageId);
    if (!message) return;

    const chatId = message.chat;
    const chat = await Chat.findById(chatId);
    if (!chat || chat.lastMessage?.toString() !== messageId.toString()) return;

    // Find the next most recent message that is NOT deleted (globally)
    const nextLastMessage = await Message.findOne({
      chat: chatId,
      isDeleted: false,
    })
      .sort({ createdAt: -1, _id: -1 });

    await Chat.findByIdAndUpdate(chatId, {
      $set: { lastMessage: nextLastMessage?._id || null }
    });
  }

  async reactToMessage(messageId: Types.ObjectId, userId: Types.ObjectId, emoji: string): Promise<IMessage | null> {
    return Message.findOneAndUpdate(
      { _id: messageId, isDeleted: false },
      [
        {
          $set: {
            reactions: {
              $let: {
                vars: {
                  existingReaction: {
                    $arrayElemAt: [
                      {
                        $filter: {
                          input: '$reactions',
                          as: 'r',
                          cond: { $eq: ['$$r.emoji', emoji] }
                        }
                      },
                      0
                    ]
                  }
                },
                in: {
                  $let: {
                    vars: {
                      updatedReactions: {
                        $cond: {
                          if: '$$existingReaction',
                          then: {
                            $map: {
                              input: '$reactions',
                              as: 'r',
                              in: {
                                $cond: {
                                  if: { $eq: ['$$r.emoji', emoji] },
                                  then: {
                                    emoji: '$$r.emoji',
                                    users: {
                                      $cond: {
                                        if: { $in: [userId, '$$r.users'] },
                                        then: {
                                          $filter: {
                                            input: '$$r.users',
                                            as: 'u',
                                            cond: { $ne: ['$$u', userId] }
                                          }
                                        },
                                        else: { $concatArrays: ['$$r.users', [userId]] }
                                      }
                                    }
                                  },
                                  else: '$$r'
                                }
                              }
                            }
                          },
                          else: {
                            $concatArrays: ['$reactions', [{ emoji, users: [userId] }]]
                          }
                        }
                      }
                    },
                    // Filter out any reactions that have empty users array
                    in: {
                      $filter: {
                        input: '$$updatedReactions',
                        as: 'r',
                        cond: { $gt: [{ $size: '$$r.users' }, 0] }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      ],
      { returnDocument: 'after', updatePipeline: true }
    ).populate('sender', USER_SELECT);
  }

  async deleteChat(chatId: Types.ObjectId, userId: Types.ObjectId): Promise<boolean> {
    const result = await Chat.updateOne(
      { _id: chatId, participants: userId },
      { $addToSet: { deletedFor: userId } }
    );
    return result.modifiedCount > 0;
  }

  async markMessagesAsRead(chatId: Types.ObjectId, userId: Types.ObjectId, receipts = true, ids?: Types.ObjectId[]): Promise<void> {
    await Message.updateMany(
      { chat: chatId, sender: { $ne: userId }, readBy: { $ne: userId }, deletedFor: { $ne: userId }, isDeleted: false, ...(ids && { _id: { $in: ids } }) },
      {
        $addToSet: { readBy: userId },
        ...(receipts ? { $set: { seenAt: new Date() } } : {})
      }
    );
  }

  async markMessageAsSeen(messageId: Types.ObjectId, userId: Types.ObjectId, receipts = true): Promise<IMessage | null> {
    return Message.findOneAndUpdate(
      { _id: messageId, sender: { $ne: userId }, isDeleted: false, deletedFor: { $ne: userId } },
      {
        $addToSet: { readBy: userId },
        ...(receipts ? { $set: { seenAt: new Date() } } : {})
      },
      { returnDocument: 'after' }
    ).populate('sender', USER_SELECT);
  }

  async getUnreadCount(chatId: Types.ObjectId, userId: Types.ObjectId): Promise<number> {
    return (await this.getUnreadCountsByChatIds([chatId], userId)).get(String(chatId)) || 0;
  }

  /**
   * Batch calculate unread counts across multiple chats in a single aggregation query.
   * Eliminates the N+1 countDocuments loop in getChats.
   */
  async getUnreadCountsByChatIds(
    chatIds: Types.ObjectId[],
    userId: Types.ObjectId
  ): Promise<Map<string, number>> {
    const unreadMap = new Map<string, number>();
    if (chatIds.length === 0) return unreadMap;

    const results = await Message.aggregate([
      {
        $match: {
          chat: { $in: chatIds },
          sender: { $ne: userId },
          readBy: { $ne: userId },
          deletedFor: { $ne: userId },
          isDeleted: false,
        },
      },
      {
        $group: {
          _id: { chat: '$chat', shareType: '$metadata.shareType', shareTargetId: '$metadata.shareTargetId' },
          count: { $sum: 1 },
        },
      },
    ]);

    const view = await messageView(userId, results.map(row => ({ metadata: row._id })));
    for (const row of results) {
      if (!view.allowed({ metadata: row._id })) continue;
      const chatId = String(row._id.chat);
      unreadMap.set(chatId, (unreadMap.get(chatId) || 0) + row.count);
    }

    return unreadMap;
  }
}

export const chatRepository = new ChatRepository();
