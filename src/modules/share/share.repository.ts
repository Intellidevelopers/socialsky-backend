import { Types } from 'mongoose';
import { Share } from './share.schema';
import { IShare } from './share.interface';

export class ShareRepository {
  async create(data: Partial<IShare>): Promise<IShare> {
    const share = new Share(data);
    return share.save();
  }

  async findBySender(senderId: Types.ObjectId): Promise<IShare[]> {
    return Share.find({ sender: senderId }).sort({ createdAt: -1 });
  }
}

export const shareRepository = new ShareRepository();
