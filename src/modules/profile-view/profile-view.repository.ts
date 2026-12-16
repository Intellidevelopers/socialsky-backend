import { Types } from 'mongoose';
import { ProfileView } from './profile-view.schema';
import { IProfileView } from './profile-view.interface';

export class ProfileViewRepository {
  async create(viewer: Types.ObjectId, profileOwner: Types.ObjectId): Promise<IProfileView> {
    const view = new ProfileView({ viewer, profileOwner });
    return view.save();
  }

  async findLastView(viewer: Types.ObjectId, profileOwner: Types.ObjectId): Promise<IProfileView | null> {
    return ProfileView.findOne({ viewer, profileOwner }).sort({ createdAt: -1 });
  }

  async findPreviousView(viewer: Types.ObjectId, profileOwner: Types.ObjectId): Promise<IProfileView | null> {
    return ProfileView.findOne({ viewer, profileOwner }).sort({ createdAt: -1 }).skip(1);
  }

  async getViewsByOwner(profileOwner: Types.ObjectId, limit: number = 20): Promise<IProfileView[]> {
    return ProfileView.find({ profileOwner })
      .populate({ path: 'viewer', select: '_id username fullName profilePhoto',
        match: { 'privacy.profileViews': { $ne: false } } })
      .sort({ createdAt: -1 })
      .limit(limit);
  }
}

export const profileViewRepository = new ProfileViewRepository();
