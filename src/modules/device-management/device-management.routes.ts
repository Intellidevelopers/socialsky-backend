import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import * as DeviceManagementController from './device-management.controller';
import { addDeviceSchema } from './device-management.validation';

const router = Router();

router.use(authenticate);

router.post('/devices', validate(addDeviceSchema), DeviceManagementController.addDevice);
router.get('/devices', DeviceManagementController.getDevices);
router.delete('/devices/:deviceId', DeviceManagementController.logoutDevice);
router.post('/devices/logout-all', DeviceManagementController.logoutAllDevices);
router.post('/devices/:deviceId/activate', DeviceManagementController.activateDevice);

export default router;
