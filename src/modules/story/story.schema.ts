import { Schema, model } from 'mongoose';
import { IStory } from './story.interface';

const storySchema = new Schema<IStory>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['image', 'video', 'text'], required: true },
    mediaType: { type: String, enum: ['image', 'video'], default: null },
    mediaUrl: { type: String },
    thumbnailUrl: { type: String, default: null },
    text: { type: String },
    backgroundGradient: { type: [String] },
    textColor: { type: String },
    duration: { type: Number, default: 5000 },
    seenBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    isDeleted: { type: Boolean, default: false },
    isArchived: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    hashtags: { type: [String], default: [] },
    mentions: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Virtual for views count
storySchema.virtual('viewsCount').get(function () {
  return this.seenBy ? this.seenBy.length : 0;
});

// Indices
storySchema.index({ user: 1, expiresAt: 1, isDeleted: 1 });
storySchema.index({ expiresAt: 1 }); // Non-TTL index for querying expired stories

export const Story = model<IStory>('Story', storySchema);
