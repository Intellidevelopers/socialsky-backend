import mongoose, { Schema } from 'mongoose';
import { ILiveStream } from './livestream.interface';

const LiveStreamSchema = new Schema<ILiveStream>(
  {
    host: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Arrays belong only to the invite-only, size-limited pilot.
    pilot: {
      type: new Schema({
        openHost: Schema.Types.ObjectId, closingAt: Date, hostMissingAt: Date,
        sessions: {
          type: Map, of: new Schema({ sid: String, version: Number, exp: Number, hash: String }, { _id: false }),
          select: false, default: undefined,
        },
        granted: [String], seen: [String], muted: [String], banned: [String],
      }, { _id: false }),
      default: undefined,
    },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    thumbnail: { type: String, default: null },
    roomName: { type: String, required: true, unique: true, index: true },
    liveKitRoomId: { type: String, default: null },
    streamKey: { type: String, required: true, unique: true },
    category: { type: String, trim: true, maxlength: 80, default: 'General', index: true },
    status: { type: String, enum: ['scheduled', 'live', 'ended'], default: 'live', index: true },
    isRecorded: { type: Boolean, default: true },
    recordingUrl: { type: String, default: null },
    playbackUrl: { type: String, default: null },
    replayPostId: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    viewerCount: { type: Number, default: 0, min: 0 },
    peakViewerCount: { type: Number, default: 0, min: 0 },
    totalLikes: { type: Number, default: 0, min: 0 },
    totalComments: { type: Number, default: 0, min: 0 },
    totalGifts: { type: Number, default: 0, min: 0 },
    totalCoins: { type: Number, default: 0, min: 0 },
    hostEarnings: { type: Number, default: 0, min: 0 },
    platformRevenue: { type: Number, default: 0, min: 0 },
    startedAt: { type: Date, default: Date.now, index: true },
    endedAt: { type: Date, default: null },
    duration: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

LiveStreamSchema.index({ 'pilot.openHost': 1 }, { unique: true, sparse: true });
LiveStreamSchema.index({ status: 1, createdAt: -1, _id: -1 });
LiveStreamSchema.index({ category: 1, status: 1, createdAt: -1, _id: -1 });
LiveStreamSchema.index({ host: 1, status: 1, startedAt: -1, _id: -1 });
LiveStreamSchema.index({ viewerCount: -1, status: 1 });

export const LiveStream = mongoose.model<ILiveStream>('LiveStream', LiveStreamSchema);
export default LiveStream;
