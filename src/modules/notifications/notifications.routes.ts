import { Router } from 'express';
import { notificationController } from './notifications.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';

const router = Router();

// All notification routes require authentication
router.use(authenticate);

router.get('/', (req, res) => notificationController.getNotifications(req, res));
router.get('/unread-count', (req, res) => notificationController.getUnreadCount(req, res));
router.patch('/:id/read', (req, res) => notificationController.markAsRead(req, res));
router.patch('/read-all', (req, res) => notificationController.markAllAsRead(req, res));

export default router;
