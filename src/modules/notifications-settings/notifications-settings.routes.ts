import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as NotificationsSettingsController from './notifications-settings.controller';

const router = Router();

router.use(authenticate);

router.get('/notifications-settings', NotificationsSettingsController.getNotificationsSettings);
router.patch('/notifications-settings', NotificationsSettingsController.updateNotificationsSettings);

export default router;
