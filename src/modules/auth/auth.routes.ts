import { requestErasure } from './account-erasure';
import { Router } from 'express';
import * as AuthController from './auth.controller';
import { validate } from '../../shared/middleware/validate.middleware';
import { body } from 'express-validator';
import { activateDevice, resendActivation } from './auth.service';
import { allowPendingDevice, authenticate } from '../../shared/middleware/auth.middleware';
import { imageUpload } from '../../shared/middleware/upload.middleware';
import {
  loginSchema,
  registerSchema,
  verifyOTPSchema,
  resendOTPSchema,
  pushTokenSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyPasswordResetOTPSchema,
  updateProfileSchema,
  publicProfileSchema,
  publicProfileByUsernameSchema,
} from './auth.validation';

const router = Router();

// Public routes
router.post('/register', validate(registerSchema), AuthController.register);
router.post('/login', validate(loginSchema), AuthController.login);
router.post('/verify-otp', validate(verifyOTPSchema), AuthController.verifyOTP);
router.post('/resend-otp', validate(resendOTPSchema), AuthController.resendOTP);
router.post('/forgot-password', validate(forgotPasswordSchema), AuthController.forgotPassword);
router.post('/verify-password-otp', validate(verifyPasswordResetOTPSchema), AuthController.verifyPasswordResetOTP);
router.post('/reset-password', validate(resetPasswordSchema), AuthController.resetPassword);
router.get('/check-username', AuthController.checkUsername);
router.get('/public-profile/:userId', authenticate, validate(publicProfileSchema), AuthController.getPublicProfile);
router.get('/public-profile/username/:username', authenticate, validate(publicProfileByUsernameSchema), AuthController.getPublicProfileByUsername);

// Protected routes
router.get('/me', authenticate, AuthController.getProfile);
router.get('/viewers', authenticate, AuthController.getViewers);
router.post('/activate-device', allowPendingDevice, validate([body('otp').isString().matches(/^\d{6}$/)]), async (req, res, next) => {
  try {
    res.json({ status: 'success', data: await activateDevice((req as any).user, req.body.otp) });
  } catch (error) { next(error); }
});
router.post('/resend-activation', allowPendingDevice, async (req, res, next) => {
  try {
    res.json({ status: 'success', data: await resendActivation((req as any).user) });
  } catch (error) { next(error); }
});
router.post('/delete-account', authenticate, validate([
  body('password').isString().isLength({ min: 1, max: 512 }),
]), async (req, res) => {
  const data = await requestErasure((req as any).user, req.body.password);
  res.status(202).json({ status: 'success', data });
});
router.post('/logout', allowPendingDevice, AuthController.logout);
router.post('/push-token', authenticate, validate(pushTokenSchema), AuthController.registerPushToken);
router.patch(
  '/profile',
  authenticate,
  imageUpload.fields([
    { name: 'profilePhoto', maxCount: 1 },
  ]),
  validate(updateProfileSchema),
  AuthController.updateProfile
);

export default router;
