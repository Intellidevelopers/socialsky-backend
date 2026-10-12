import { Types } from 'mongoose';
import { LiveStream } from './livestream.schema';
import { ILiveStream } from './livestream.interface';
import { LiveQueryDto } from './livestream.types';

export class LiveStreamRepository {
  async create(data: Partial<ILiveStream>): Promise<ILiveStream> {
    return LiveStream.create(data);
  }

  async findById(id: string | Types.ObjectId): Promise<ILiveStream | null> {
    return LiveStream.findById(id).populate('host', '_id username fullName profilePhoto isVerified').exec();
  }

  async findLiveByHost(host: Types.ObjectId): Promise<ILiveStream | null> {
    return LiveStream.findOne({ host, status: 'live' }).exec();
  }

  async findActive(query: LiveQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Math.min(Number(query.limit) || 20, 50);
    const skip = (page - 1) * limit;
    const filter: any = { status: 'live' };

    if (query.category) filter.category = query.category;
    if (query.search) {
      filter.$or = [
        { title: { $regex: query.search, $options: 'i' } },
        { description: { $regex: query.search, $options: 'i' } },
        { category: { $regex: query.search, $options: 'i' } },
      ];
    }

    const sort =
      query.sort === 'viewed'
        ? { peakViewerCount: -1, createdAt: -1 }
        : query.sort === 'newest'
          ? { createdAt: -1 }
          : { viewerCount: -1, totalLikes: -1, createdAt: -1 };

    const [streams, total] = await Promise.all([
      LiveStream.find(filter)
        .populate('host', '_id username fullName profilePhoto isVerified')
        .sort(sort as any)
        .skip(skip)
        .limit(limit)
        .exec(),
      LiveStream.countDocuments(filter),
    ]);

    return { streams, total, page, limit };
  }

  async endStream(id: Types.ObjectId, host: Types.ObjectId, duration: number): Promise<ILiveStream | null> {
    return LiveStream.findOneAndUpdate(
      { _id: id, host, status: 'live' },
      { status: 'ended', endedAt: new Date(), duration, viewerCount: 0 },
      { returnDocument: 'after' }
    ).exec();
  }

  async updateCounters(id: string, counters: Partial<Pick<ILiveStream, 'viewerCount' | 'peakViewerCount' | 'totalLikes' | 'totalComments' | 'totalGifts' | 'totalCoins' | 'hostEarnings' | 'platformRevenue'>>) {
    return LiveStream.findByIdAndUpdate(id, { $set: counters }, { returnDocument: 'after' }).exec();
  }

  async incrementGiftTotals(id: string, totals: { totalGifts: number; totalCoins: number; hostEarnings: number; platformRevenue: number }) {
    return LiveStream.findByIdAndUpdate(
      id,
      {
        $inc: {
          totalGifts: totals.totalGifts,
          totalCoins: totals.totalCoins,
          hostEarnings: totals.hostEarnings,
          platformRevenue: totals.platformRevenue,
        },
      },
      { returnDocument: 'after' }
    ).exec();
  }

  async attachRecording(id: string, data: { recordingUrl?: string; playbackUrl?: string; replayPostId?: Types.ObjectId }) {
    return LiveStream.findByIdAndUpdate(id, { $set: data }, { returnDocument: 'after' }).exec();
  }
}

export const liveStreamRepository = new LiveStreamRepository();
