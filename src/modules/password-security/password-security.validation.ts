import { body, param } from 'express-validator';

import { deviceSchema } from '../auth/auth.validation';

export const changePasswordSchema = [
  body('currentPassword').isString().isLength({ max: 512 }).notEmpty().withMessage('Current password is required'),
  body('newPassword').isString().isLength({ max: 512 })
    .isLength({ min: 8 })
    .withMessage('New password must be at least 8 characters long'),
];

export const enableTwoFactorAppSchema = [
  body('code').isString().matches(/^\d{6}$/).withMessage('Code must be 6 digits'),
];

export const sendTwoFactorEmailCodeSchema = [
  body('email').optional().isEmail().withMessage('Please provide a valid email'),
];

export const enableTwoFactorEmailSchema = [
  body('email').optional().isEmail().withMessage('Please provide a valid email'),
  body('code').isString().matches(/^\d{6}$/).withMessage('Code must be 6 digits'),
];

export const updateSecurityEmailsSchema = [
  body('loginAlerts').optional().isBoolean().withMessage('loginAlerts must be a boolean'),
  body('passwordChanges').optional().isBoolean().withMessage('passwordChanges must be a boolean'),
  body('twoFactorChanges').optional().isBoolean().withMessage('twoFactorChanges must be a boolean'),
  body('suspiciousActivity').optional().isBoolean().withMessage('suspiciousActivity must be a boolean'),
];

export const markSecurityEmailReadSchema = [
  param('emailId').isMongoId().withMessage('Invalid email ID'),
];

export const verifyTwoFactorAppSchema = [
  ...deviceSchema,
  body('tempToken').isString().isLength({ min: 1, max: 1024 }).withMessage('Temporary token is required'),
  body('code').isString().matches(/^\d{6}$/).withMessage('Code must be 6 digits'),
];

export const verifyTwoFactorEmailSchema = [
  ...deviceSchema,
  body('tempToken').isString().isLength({ min: 1, max: 1024 }).withMessage('Temporary token is required'),
  body('code').isString().matches(/^\d{6}$/).withMessage('Code must be 6 digits'),
];

export const resendTwoFactorEmailCodeSchema = [
  body('tempToken').isString().isLength({ min: 1, max: 1024 }).withMessage('Temporary token is required'),
];