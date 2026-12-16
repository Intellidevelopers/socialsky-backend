import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as DeviceManagementController from './device-management.controller';

const router = Router();

router.get('/devices', authenticate, DeviceManagementController.getDevices);
router.delete('/devices/:deviceId', authenticate, DeviceManagementController.logoutDevice);
router.post('/devices/logout-all', authenticate, DeviceManagementController.logoutAllDevices);

export default router;
