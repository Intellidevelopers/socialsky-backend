import { body } from 'express-validator';

const validDeviceTypes = ['mobile', 'desktop', 'tablet', 'ios', 'android', 'web', 'windows', 'macos', 'linux'];

export const addDeviceSchema = [
  body('deviceId').optional().isString(),
  body('deviceName').isString().withMessage('Device name is required'),
  body('deviceType').isIn(validDeviceTypes).withMessage('Invalid device type'),
  body('location').optional().isString(),
  body('ipAddress').optional().isString(),
  body('userAgent').optional().isString()
];
