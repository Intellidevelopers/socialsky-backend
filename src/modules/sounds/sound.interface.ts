import { Document, Types } from 'mongoose';

export type SoundSource = 'test' | 'upload' | 'licensed';

export interface ISound extends Document {
  _id: Types.ObjectId;
  title: string;
  artist: string;
  audioUrl: string;
  coverUrl?: string | null;
  duration: number; // in seconds
  usageCount: number;
  source: SoundSource;
  license: string;
  isOriginal: boolean;
  originalPost?: Types.ObjectId;
  owner?: Types.ObjectId | null;
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

export interface SoundQueryDto {
  q?: string;
  page?: number;
  limit?: number;
  source?: SoundSource;
}
