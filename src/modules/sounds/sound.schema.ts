import mongoose, { Schema } from 'mongoose';
import { ISound } from './sound.interface';

const SoundSchema = new Schema<ISound>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    artist: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    audioUrl: {
      type: String,
      required: true,
    },
    coverUrl: {
      type: String,
      default: null,
    },
    duration: {
      type: Number,
      required: true,
      default: 0,
    },
    usageCount: {
      type: Number,
      default: 0,
      index: true,
    },
    source: {
      type: String,
      enum: ['test', 'upload', 'licensed'],
      default: 'test',
    },
    license: {
      type: String,
      default: 'Royalty-Free / CC0',
    },
    isOriginal: {
      type: Boolean,
      default: false,
    },
    originalPost: { type: Schema.Types.ObjectId, ref: 'Post' },
    owner: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

SoundSchema.index({ title: 'text', artist: 'text' });
SoundSchema.index({ usageCount: -1 });

export const Sound = mongoose.model<ISound>('Sound', SoundSchema);
