import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as NotificationsSettingsController from './notifications-settings.controller';

const router = Router();

router.get('/notifications-settings', authenticate, NotificationsSettingsController.getNotificationsSettings);
router.patch('/notifications-settings', authenticate, NotificationsSettingsController.updateNotificationsSettings);

export default router;
