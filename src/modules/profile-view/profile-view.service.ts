import { User } from '../auth/auth.schema';
import { Types } from 'mongoose';
import { profileViewRepository } from './profile-view.repository';
import { notificationService } from '../notifications/notifications.service';
import logger from '../../shared/logger';

export class ProfileViewService {
  private readonly THROTTLE_TIME = 24 * 60 * 60 * 1000; // 24 hours

  async logView(viewerId: Types.ObjectId, profileOwnerId: Types.ObjectId) {
    if (viewerId.toString() === profileOwnerId.toString()) {
      return; // Don't log self-views
    }

    try {
      // Both parties must participate. Recheck before each new visit.
      const count = await User.countDocuments({
        _id: { $in: [viewerId, profileOwnerId] }, 'privacy.profileViews': { $ne: false },
        isEmailVerified: true, deletedAt: null, suspendedAt: null,
        blockedUsers: { $nin: [viewerId, profileOwnerId] },
      });
      if (count !== 2) return;
      // 1. Log the view
      await profileViewRepository.create(viewerId, profileOwnerId);

      // 2. Check for throttling
      const previousView = await profileViewRepository.findPreviousView(viewerId, profileOwnerId);
      
      const now = new Date();
      const needsNotification = !previousView || (now.getTime() - previousView.createdAt.getTime() > this.THROTTLE_TIME);

      if (needsNotification) {
        await notificationService.createNotification({
          recipient: profileOwnerId,
          sender: viewerId,
          type: 'profile_view' as any,
        });
      }
    } catch (error) {
      logger.error('Error logging profile view:', error);
    }
  }

  async getProfileViews(profileOwnerId: Types.ObjectId) {
    if (!await User.exists({ _id: profileOwnerId, 'privacy.profileViews': { $ne: false } })) return [];
    return (await profileViewRepository.getViewsByOwner(profileOwnerId)).filter(row => row.viewer);
  }
}

export const profileViewService = new ProfileViewService();
