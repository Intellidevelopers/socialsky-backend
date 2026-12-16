import { Router } from 'express';
import authRoutes  from '../modules/auth/auth.routes';
import postRoutes  from '../modules/posts/posts.routes';
import followRoutes from '../modules/follow/follow.routes';
import notificationRoutes from '../modules/notifications/notifications.routes';
import chatRoutes from '../modules/chat/chat.routes';
import storyRoutes from '../modules/story/story.routes';
import shareRoutes from '../modules/share/share.routes';
import reportRoutes from '../modules/reports/reports.routes';
import mentionRoutes from '../modules/mentions/mention.routes';
import hashtagRoutes from '../modules/hashtags/hashtag.routes';
import searchRoutes from '../modules/search/search.routes';
import soundRoutes from '../modules/sounds/sound.routes';
import rankingRoutes from '../modules/ranking/ranking.routes';
import privacySafetyRoutes from '../modules/privacy-safety/privacy-safety.routes';
import deviceManagementRoutes from '../modules/device-management/device-management.routes';
import watchHistoryRoutes from '../modules/watch-history/watch-history.routes';
import contentPreferencesRoutes from '../modules/content-preferences/content-preferences.routes';
import passwordSecurityRoutes from '../modules/password-security/password-security.routes';
import playbackTelemetryRoutes from '../modules/playback-telemetry/playback-telemetry.routes';
import notificationsSettingsRoutes from '../modules/notifications-settings/notifications-settings.routes';
import accountSettings from '../modules/account-settings/account-settings.routes';
import mediaSettings from '../modules/media-settings/media-settings.routes';
import familySettings from '../modules/family-settings/family-settings.routes';
import adsRoutes from '../modules/ads';

const router = Router();

router.use('/auth',  authRoutes);
router.use('/users', authRoutes); // Shared with auth for profile/username checks
router.use('/posts', postRoutes);
router.use('/sounds', soundRoutes);
router.use('/ranking', rankingRoutes);
router.use('/videos/ranking', rankingRoutes); // Alias for video-ranking endpoint convention
router.use('/follows', followRoutes);
router.use('/notifications', notificationRoutes);
router.use('/chat', chatRoutes);
router.use('/stories', storyRoutes);
router.use('/share', shareRoutes);
router.use('/reports', reportRoutes);
router.use('/mentions', mentionRoutes);
router.use('/hashtags', hashtagRoutes);
router.use('/search', searchRoutes);
router.use('/playback-telemetry', playbackTelemetryRoutes);

router.use('/settings/account', accountSettings);
router.use('/settings/media', mediaSettings);
router.use('/settings/family', familySettings);
router.use('/settings', privacySafetyRoutes);
router.use('/settings', deviceManagementRoutes);
router.use('/settings', watchHistoryRoutes);
router.use('/settings', contentPreferencesRoutes);
router.use('/settings', notificationsSettingsRoutes);
router.use('/security', passwordSecurityRoutes);
router.use('/ads', adsRoutes);

export default router;
