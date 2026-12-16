import { body, param } from 'express-validator';

const email = () => body('email').isString().bail().trim().isLength({ max: 254 }).isEmail().withMessage('Please provide a valid email');
export const deviceSchema = [
  body('device').optional().isObject({ strict: true }),
  body('device.name').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('device.deviceId').optional({ nullable: true }).isString().isLength({ min: 1, max: 150 }),
  body('device.type').optional().isIn(['mobile','desktop','tablet','ios','android','web','windows','macos','linux']),
];
export const registerSchema = [
  body('fullName').optional().isString().trim().isLength({ min: 1, max: 100 }),
  body('username').optional().isString().trim().isLength({ min: 1, max: 64 }),
  email(),
  body('password').isString().bail().isLength({ max: 512 })
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long'),
];

export const loginSchema = [
  ...deviceSchema,
  email(),
  body('password').isString().bail().isLength({ max: 512 }).notEmpty().withMessage('Password is required'),
];

export const verifyOTPSchema = [
  ...deviceSchema,
  email(),
  body('otp').isString().matches(/^\d{6}$/).withMessage('OTP must be 6 digits'),
];

export const resendOTPSchema = [
  email(),
];

export const pushTokenSchema = [
  body('pushToken').isString().isLength({ min: 1, max: 512 }).withMessage('Push token is required'),
];

export const forgotPasswordSchema = [
  email(),
];

export const resetPasswordSchema = [
  email(),
  body('resetToken').isString().isLength({ min: 1, max: 1024 }),
  body('password').isString().bail().isLength({ max: 512 })
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long'),
];

export const verifyPasswordResetOTPSchema = [
  email(),
  body('otp').isString().matches(/^\d{6}$/).withMessage('OTP must be 6 digits'),
];

export const updateProfileSchema = [
  body('fullName').optional().isString().trim().isLength({ min: 1, max: 100 }).withMessage('Full name cannot be empty'),
  body('username').optional().isString().trim().isLength({ min: 1, max: 64 }).withMessage('Username cannot be empty'),
  body('bio').optional().isString().isLength({ max: 160 }).withMessage('Bio cannot exceed 160 characters'),
  body('location').optional().customSanitizer((value) => {
    if (typeof value === 'string' && value.trim() !== '') {
      try { return JSON.parse(value); } catch { return value; }
    }
    return value;
  }),
  body('location').optional().isObject({ strict: true }),
  body('location.*').optional().isString().isLength({ max: 100 }),
  body('location.country').optional().customSanitizer(v => v === '' ? undefined : v).notEmpty().withMessage('Country cannot be empty'),
  body('location.state').optional().customSanitizer(v => v === '' ? undefined : v).notEmpty().withMessage('State cannot be empty'),
  body('location.city').optional().customSanitizer(v => v === '' ? undefined : v),
  body('link1').optional().customSanitizer(v => v === '' ? null : v).if(body('link1').exists().notEmpty()).isURL().withMessage('Link 1 must be a valid URL'),
  body('profilePhoto').optional({ checkFalsy: true }).isString().isURL({ protocols: ['https'], require_protocol: true }).isLength({ max: 2048 }),
  body('interests')
    .optional()
    .customSanitizer((value) => {
      if (typeof value === 'string') {
        try { return JSON.parse(value); } catch { return value; }
      }
      return value;
    })
    .isArray({ max: 50 }).withMessage('Interests must be an array'),
  body('interests.*').optional().isString().isLength({ max: 80 }),
];

export const publicProfileSchema = [
  param('userId').isMongoId().withMessage('Invalid user ID'),
];

export const publicProfileByUsernameSchema = [
  param('username').isString().notEmpty().withMessage('Username is required'),
];
