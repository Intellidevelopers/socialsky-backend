import { Document, Types } from 'mongoose';

export type LiveStreamStatus = 'scheduled' | 'live' | 'ended';

export interface ILiveStream extends Document {
  host: Types.ObjectId;
  title: string;
  description?: string;
  thumbnail?: string;
  roomName: string;
  liveKitRoomId?: string;
  streamKey: string;
  category?: string;
  status: LiveStreamStatus;
  isRecorded: boolean;
  recordingUrl?: string | null;
  playbackUrl?: string | null;
  replayPostId?: Types.ObjectId | null;
  viewerCount: number;
  peakViewerCount: number;
  totalLikes: number;
  totalComments: number;
  totalGifts: number;
  totalCoins: number;
  hostEarnings: number;
  platformRevenue: number;
  startedAt?: Date;
  endedAt?: Date | null;
  duration: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ILiveParticipant {
  userId: string;
  joinedAt: string;
}
