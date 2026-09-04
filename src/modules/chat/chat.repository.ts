import { Types } from 'mongoose';
import { Chat, Message } from './chat.schema';
import { IChat, IMessage } from './chat.interface';
import { ChatQueryDto, MessageQueryDto } from './chat.types';

const USER_SELECT = '_id username fullName profilePhoto';

export class ChatRepository {
  async findChatById(chatId: Types.ObjectId): Promise<IChat | null> {
    return Chat.findOne({ _id: chatId, isDeleted: false });
  }

  async findChatByParticipants(participants: Types.ObjectId[]): Promise<IChat | null> {
    return Chat.findOne({
      participants: { $all: participants, $size: participants.length },
      isDeleted: false,
    });
  }

  async createChat(participants: Types.ObjectId[]): Promise<IChat> {
    const chat = new Chat({ participants });
    return chat.save();
  }

  async getChats(userId: Types.ObjectId, query: ChatQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const chats = await Chat.find({
      participants: userId,
      isDeleted: false,
      deletedFor: { $ne: userId },
    })
      .populate('participants', USER_SELECT)
      .populate({
        path: 'lastMessage',
        match: { deletedFor: { $ne: userId } },
        populate: { path: 'sender', select: USER_SELECT },
      })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // For each chat, if the globally lastMessage was deleted for THIS user,
    // find the next most recent message that IS visible to them.
    const enrichedChats = await Promise.all(
      chats.map(async (chat: any) => {
        if (!chat.lastMessage) {
          const actualLastMessage = await Message.findOne({
            chat: chat._id,
            isDeleted: false,
            deletedFor: { $ne: userId },
          })
            .populate('sender', USER_SELECT)
            .sort({ createdAt: -1 })
            .lean();
          
          return { ...chat, lastMessage: actualLastMessage };
        }
        return chat;
      })
    );

    const total = await Chat.countDocuments({
      participants: userId,
      isDeleted: false,
      deletedFor: { $ne: userId },
    });

    return { chats: enrichedChats, total };
  }

  async getMessages(chatId: Types.ObjectId, userId: Types.ObjectId, query: MessageQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const messages = await Message.find({
      chat: chatId,
      isDeleted: false,
      deletedFor: { $ne: userId },
    })
      .populate('sender', USER_SELECT)
      .populate({
        path: 'replyTo',
        match: { deletedFor: { $ne: userId } },
        populate: { path: 'sender', select: USER_SELECT },
      })
      .populate({
        path: 'forwardFrom.user',
        select: USER_SELECT,
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Message.countDocuments({
      chat: chatId,
      isDeleted: false,
      deletedFor: { $ne: userId },
    });

    return { messages, total };
  }

  async saveMessage(data: Partial<IMessage>): Promise<IMessage> {
    const message = new Message(data);
    await message.save();
    
    // Update last message in chat and clear deletedFor list
    await Chat.findByIdAndUpdate(data.chat, {
      $set: { 
        lastMessage: message._id,
        updatedAt: new Date(),
        deletedFor: [] 
      }
    });

    return message;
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
      .sort({ createdAt: -1 });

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

  async markMessagesAsRead(chatId: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
    await Message.updateMany(
      { chat: chatId, sender: { $ne: userId }, readBy: { $ne: userId } },
      { 
        $addToSet: { readBy: userId },
        $set: { seenAt: new Date() }
      }
    );
  }

  async markMessageAsSeen(messageId: Types.ObjectId, userId: Types.ObjectId): Promise<IMessage | null> {
    return Message.findOneAndUpdate(
      { _id: messageId, sender: { $ne: userId } },
      { 
        $addToSet: { readBy: userId },
        $set: { seenAt: new Date() } 
      },
      { returnDocument: 'after' }
    ).populate('sender', USER_SELECT);
  }

  async getUnreadCount(chatId: Types.ObjectId, userId: Types.ObjectId): Promise<number> {
    return Message.countDocuments({
      chat: chatId,
      sender: { $ne: userId },
      readBy: { $ne: userId },
      isDeleted: false,
    });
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
          isDeleted: false,
        },
      },
      {
        $group: {
          _id: '$chat',
          count: { $sum: 1 },
        },
      },
    ]);

    for (const r of results) {
      unreadMap.set(r._id.toString(), r.count);
    }

    return unreadMap;
  }
}

export const chatRepository = new ChatRepository();
