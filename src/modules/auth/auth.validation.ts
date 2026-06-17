import { body, param } from 'express-validator';

export const registerSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
  body('password')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long'),
];

export const loginSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
  body('password').notEmpty().withMessage('Password is required'),
];

export const verifyOTPSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits'),
];

export const resendOTPSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
];

export const pushTokenSchema = [
  body('pushToken').notEmpty().withMessage('Push token is required'),
];

export const forgotPasswordSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
];

export const resetPasswordSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits'),
  body('password')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long'),
];

export const verifyPasswordResetOTPSchema = [
  body('email').isEmail().withMessage('Please provide a valid email'),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits'),
];

export const updateProfileSchema = [
  body('fullName').optional().notEmpty().withMessage('Full name cannot be empty'),
  body('username').optional().notEmpty().withMessage('Username cannot be empty'),
  body('bio').optional().isLength({ max: 160 }).withMessage('Bio cannot exceed 160 characters'),
  body('location').optional().customSanitizer((value) => {
    if (typeof value === 'string' && value.trim() !== '') {
      try { return JSON.parse(value); } catch { return value; }
    }
    return value;
  }),
  body('location.country').optional().customSanitizer(v => v === '' ? undefined : v).notEmpty().withMessage('Country cannot be empty'),
  body('location.state').optional().customSanitizer(v => v === '' ? undefined : v).notEmpty().withMessage('State cannot be empty'),
  body('location.city').optional().customSanitizer(v => v === '' ? undefined : v),
  body('link1').optional().customSanitizer(v => v === '' ? null : v).if(body('link1').exists().notEmpty()).isURL().withMessage('Link 1 must be a valid URL'),
  body('link2').optional().customSanitizer(v => v === '' ? null : v).if(body('link2').exists().notEmpty()).isURL().withMessage('Link 2 must be a valid URL'),
  body('profilePhoto').optional(),
  body('coverImage').optional(),
  body('interests')
    .optional()
    .customSanitizer((value) => {
      if (typeof value === 'string') {
        try { return JSON.parse(value); } catch { return value; }
      }
      return value;
    })
    .isArray().withMessage('Interests must be an array'),
];

export const publicProfileSchema = [
  param('userId').isMongoId().withMessage('Invalid user ID'),
];

export const publicProfileByUsernameSchema = [
  param('username').isString().notEmpty().withMessage('Username is required'),
];
