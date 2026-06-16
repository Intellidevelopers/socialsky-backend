import { Types } from 'mongoose';
import { LiveAnalytics } from './live-analytics.schema';

export class LiveAnalyticsRepository {
  async upsert(stream: Types.ObjectId, host: Types.ObjectId, data: Partial<Record<string, unknown>>) {
    return LiveAnalytics.findOneAndUpdate(
      { stream },
      { $set: { host, ...data } },
      { returnDocument: 'after', upsert: true }
    ).exec();
  }

  async findByStream(stream: Types.ObjectId) {
    return LiveAnalytics.findOne({ stream }).exec();
  }
}

export const liveAnalyticsRepository = new LiveAnalyticsRepository();
