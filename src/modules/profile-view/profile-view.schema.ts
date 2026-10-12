import mongoose, { Schema } from 'mongoose';
import { IProfileView } from './profile-view.interface';

const ProfileViewSchema = new Schema<IProfileView>(
  {
    viewer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    profileOwner: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

// Index for performance and throttling
ProfileViewSchema.index({ profileOwner: 1, createdAt: -1, _id: -1 });
ProfileViewSchema.index({ profileOwner: 1, viewer: 1, createdAt: -1 });

export const ProfileView = mongoose.model<IProfileView>('ProfileView', ProfileViewSchema);
