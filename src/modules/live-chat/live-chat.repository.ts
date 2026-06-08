import { Types } from 'mongoose';
import { LiveComment } from './live-chat.schema';

export class LiveChatRepository {
  async create(stream: Types.ObjectId, user: Types.ObjectId, message: string) {
    return LiveComment.create({ stream, user, message });
  }

  async list(stream: Types.ObjectId, limit = 50) {
    return LiveComment.find({ stream, isDeleted: false })
      .populate('user', '_id username fullName profilePhoto isVerified')
      .sort({ createdAt: -1 })
      .limit(Math.min(limit, 100))
      .exec();
  }
}

export const liveChatRepository = new LiveChatRepository();
