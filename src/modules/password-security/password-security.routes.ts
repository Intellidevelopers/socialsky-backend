import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import * as PasswordSecurityController from './password-security.controller';
import {
  changePasswordSchema,
  enableTwoFactorAppSchema,
  sendTwoFactorEmailCodeSchema,
  enableTwoFactorEmailSchema,
  updateSecurityEmailsSchema,
} from './password-security.validation';

const router = Router();

router.use(authenticate);

// Change password
router.post('/change-password', validate(changePasswordSchema), PasswordSecurityController.changePassword);

// Two-factor authentication (app)
router.post('/2fa/app/setup', PasswordSecurityController.setupTwoFactorApp);
router.post('/2fa/app/enable', validate(enableTwoFactorAppSchema), PasswordSecurityController.enableTwoFactorApp);

// Two-factor authentication (email)
router.post('/2fa/email/send-code', validate(sendTwoFactorEmailCodeSchema), PasswordSecurityController.sendTwoFactorEmailCode);
router.post('/2fa/email/enable', validate(enableTwoFactorEmailSchema), PasswordSecurityController.enableTwoFactorEmail);

// Disable 2FA
router.post('/2fa/disable', PasswordSecurityController.disableTwoFactor);

// Security settings
router.get('/settings', PasswordSecurityController.getSecuritySettings);

// Security emails
router.patch('/security-emails', validate(updateSecurityEmailsSchema), PasswordSecurityController.updateSecurityEmails);
router.get('/security-emails/history', PasswordSecurityController.getSecurityEmailsHistory);
router.patch('/security-emails/:emailId/mark-read', PasswordSecurityController.markSecurityEmailAsRead);

export default router;