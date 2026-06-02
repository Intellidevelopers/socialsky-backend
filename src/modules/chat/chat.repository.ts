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
        populate: { path: 'sender', select: USER_SELECT },
      })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Chat.countDocuments({
      participants: userId,
      isDeleted: false,
      deletedFor: { $ne: userId },
    });

    return { chats, total };
  }

  async getMessages(chatId: Types.ObjectId, query: MessageQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const messages = await Message.find({
      chat: chatId,
      isDeleted: false,
    })
      .populate('sender', USER_SELECT)
      .populate({
        path: 'replyTo',
        populate: { path: 'sender', select: USER_SELECT },
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Message.countDocuments({
      chat: chatId,
      isDeleted: false,
    });

    return { messages, total };
  }

  async saveMessage(data: Partial<IMessage>): Promise<IMessage> {
    const message = new Message(data);
    await message.save();
    
    // Update last message in chat
    await Chat.findByIdAndUpdate(data.chat, {
      lastMessage: message._id,
      updatedAt: new Date(),
      $pull: { deletedFor: { $exists: true } } // Clear deletedFor when new message arrives
    });

    return message;
  }

  async deleteMessage(messageId: Types.ObjectId, userId: Types.ObjectId): Promise<boolean> {
    const result = await Message.updateOne(
      { _id: messageId, sender: userId },
      { $set: { isDeleted: true } }
    );
    return result.modifiedCount > 0;
  }

  async likeMessage(messageId: Types.ObjectId, userId: Types.ObjectId): Promise<IMessage | null> {
    return Message.findOneAndUpdate(
      { _id: messageId, isDeleted: false },
      { $addToSet: { likes: userId } },
      { new: true }
    );
  }

  async unlikeMessage(messageId: Types.ObjectId, userId: Types.ObjectId): Promise<IMessage | null> {
    return Message.findOneAndUpdate(
      { _id: messageId, isDeleted: false },
      { $pull: { likes: userId } },
      { new: true }
    );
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
      { $addToSet: { readBy: userId } }
    );
  }

  async getUnreadCount(chatId: Types.ObjectId, userId: Types.ObjectId): Promise<number> {
    return Message.countDocuments({
      chat: chatId,
      sender: { $ne: userId },
      readBy: { $ne: userId },
      isDeleted: false,
    });
  }
}

export const chatRepository = new ChatRepository();
