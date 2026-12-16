import bcrypt from 'bcrypt';
import speakeasy from 'speakeasy';
import QRCode from 'qrcode';
import jwt from 'jsonwebtoken';
import * as PasswordSecurityRepository from './password-security.repository';
import * as AuthRepository from '../auth/auth.repository';
import { User } from '../auth/auth.schema';
import { completeLogin } from '../auth/auth.service';
import { ValidationError } from '../../shared/errors/app-error';
import { 
  ChangePasswordDTO, 
  EnableTwoFactorAppDTO, 
  EnableTwoFactorEmailDTO, 
  UpdateSecurityEmailsDTO 
} from './password-security.types';
import { OTPService } from '../../shared/services/otp.service';
import { EmailService } from '../../shared/services/email.service';
import { env } from '../../config/env';

// Helper function to create security email
const logSecurityEvent = async (
  userId: string, 
  title: string, 
  description: string, 
  type: 'security' | 'alert'
) => {
  try {
    await PasswordSecurityRepository.createSecurityEmail(userId, {
      title,
      description,
      type,
    });
  } catch (error) {
    console.error('[SECURITY EMAIL] Failed to create security email log:', error);
  }
};

export const changePassword = async (userId: string, data: ChangePasswordDTO) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new ValidationError('User not found');

  const isMatch = await bcrypt.compare(data.currentPassword, user.password);
  if (!isMatch) throw new ValidationError('Current password is incorrect');

  await AuthRepository.updatePassword(userId, data.newPassword, user.tokenVersion);

  // Send email notification if enabled and log event
  if (user.passwordSecurity?.securityEmails?.passwordChanges) {
    EmailService.sendLoginAlertEmail(user.email, 'Password Changed')
      .catch(err => console.error('[PASSWORD] Email notification error:', err));
    
    await logSecurityEvent(
      userId, 
      'Password Changed', 
      'Your password was successfully changed', 
      'security'
    );
  }

  return { message: 'Password changed successfully' };
};

export const setupTwoFactorApp = async (userId: string) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new ValidationError('User not found');

  if (user.passwordSecurity?.twoFactorEnabled) throw new ValidationError('Disable the existing method before setting up a new one');
  const secret = speakeasy.generateSecret({
    name: `SocialSky`,
  });

  const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url!);

  await PasswordSecurityRepository.updateTwoFactorSettings(userId, {
    twoFactorSecret: secret.base32,
  });

  return {
    secret: secret.base32,
    otpauthUrl: secret.otpauth_url,
    qrCode: qrCodeUrl,
  };
};

export const enableTwoFactorApp = async (userId: string, data: EnableTwoFactorAppDTO) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new ValidationError('User not found');
  if (!user.passwordSecurity?.twoFactorSecret) throw new ValidationError('2FA not set up');

  const verified = speakeasy.totp.verify({
    secret: user.passwordSecurity.twoFactorSecret,
    encoding: 'base32',
    token: data.code,
  });

  if (!verified) throw new ValidationError('Invalid verification code');

  await PasswordSecurityRepository.updateTwoFactorSettings(userId, {
    twoFactorEnabled: true,
    twoFactorMethod: 'app',
  });

  // Send email notification if enabled and log event
  if (user.passwordSecurity?.securityEmails?.twoFactorChanges) {
    EmailService.sendLoginAlertEmail(user.email, 'Two-Factor Authentication Enabled (App)')
      .catch(err => console.error('[2FA] Email notification error:', err));
    
    await logSecurityEvent(
      userId, 
      'Two-Factor Authentication Enabled', 
      'Authenticator app verification is now enabled', 
      'security'
    );
  }

  return { message: 'Two-factor authentication enabled successfully' };
};

export const sendTwoFactorEmailCode = async (userId: string, email?: string) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new ValidationError('User not found');

  if (email && user.email !== email) throw new ValidationError('Use the verified account email');
  const recipientEmail = user.email;
  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(recipientEmail, otp, '2fa-email', userId + '/' + user.tokenVersion);

  // Send email using our new service method
  await EmailService.sendTwoFactorEmailCode(recipientEmail, otp);

  return { message: 'Verification code sent to email' };
};

export const enableTwoFactorEmail = async (userId: string, data: EnableTwoFactorEmailDTO) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new ValidationError('User not found');

  if (data.email && user.email !== data.email) throw new ValidationError('Use the verified account email');
  const recipientEmail = user.email;
  const verified = await OTPService.verifyOTP(recipientEmail, data.code, '2fa-email', userId + '/' + user.tokenVersion);
  if (!verified) throw new ValidationError('Invalid verification code');

  await PasswordSecurityRepository.updateTwoFactorSettings(userId, {
    twoFactorEnabled: true,
    twoFactorMethod: 'email',
    twoFactorSecret: undefined,
  });

  // Send email notification if enabled and log event
  if (user.passwordSecurity?.securityEmails?.twoFactorChanges) {
    EmailService.sendLoginAlertEmail(user.email, 'Two-Factor Authentication Enabled (Email)')
      .catch(err => console.error('[2FA] Email notification error:', err));
    
    await logSecurityEvent(
      userId, 
      'Two-Factor Authentication Enabled', 
      'Email verification is now enabled', 
      'security'
    );
  }

  return { message: 'Two-factor authentication enabled successfully' };
};

export const disableTwoFactor = async (userId: string) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new ValidationError('User not found');

  await PasswordSecurityRepository.updateTwoFactorSettings(userId, {
    twoFactorEnabled: false,
    twoFactorMethod: undefined,
    twoFactorSecret: undefined,
  });

  // Send email notification if enabled and log event
  if (user.passwordSecurity?.securityEmails?.twoFactorChanges) {
    EmailService.sendLoginAlertEmail(user.email, 'Two-Factor Authentication Disabled')
      .catch(err => console.error('[2FA] Email notification error:', err));
    
    await logSecurityEvent(
      userId, 
      'Two-Factor Authentication Disabled', 
      'Two-factor authentication has been turned off', 
      'security'
    );
  }

  return { message: 'Two-factor authentication disabled successfully' };
};

export const getSecuritySettings = async (userId: string) => {
  const settings = await PasswordSecurityRepository.getUserPasswordSecurity(userId);
  if (!settings) throw new ValidationError('User not found');
  return { settings };
};

export const updateSecurityEmails = async (userId: string, data: UpdateSecurityEmailsDTO) => {
  const user = await PasswordSecurityRepository.updateSecurityEmailSettings(userId, data);
  if (!user) throw new ValidationError('User not found');
  return { 
    message: 'Security email settings updated successfully',
    settings: user.passwordSecurity?.securityEmails 
  };
};

export const getSecurityEmailsHistory = async (userId: string) => {
  const emails = await PasswordSecurityRepository.getSecurityEmailsByUserId(userId);
  return { emails };
};

export const markSecurityEmailAsRead = async (userId: string, emailId: string) => {
  const email = await PasswordSecurityRepository.markSecurityEmailAsRead(emailId, userId);
  return { email };
};

type LoginMethod = 'app' | 'email';
const getChallenge = async (tempToken: string, method: LoginMethod) => {
  let claims: jwt.JwtPayload;
  const invalid = new ValidationError('Invalid or expired challenge');
  try {
    claims = jwt.verify(tempToken, env.JWT.SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch { throw invalid; }
  if (claims.type !== '2fa-temp' || claims.method !== method || !claims.challenge) throw invalid;
  const filter = {
    _id: claims.userId, loginChallenge: claims.challenge, tokenVersion: claims.tokenVersion,
    deletedAt: null, suspendedAt: null, isEmailVerified: true,
    'passwordSecurity.twoFactorEnabled': true, 'passwordSecurity.twoFactorMethod': method,
    challengeAttempts: { $lt: 5 },
  };
  const user = await User.findOne(filter);
  if (!user) throw invalid;
  return { user, filter };
};

const verifyChallenge = async (method: LoginMethod, tempToken: string, code: string, req?: any, deviceInfo?: any) => {
  const { user, filter } = await getChallenge(tempToken, method);
  const step = Math.floor(Date.now() / 30_000);
  const valid = method === 'email'
    ? await OTPService.verifyOTP(user.email, code, 'login-2fa', filter.loginChallenge)
    : user.passwordSecurity.twoFactorSecret && speakeasy.totp.verify({
        secret: user.passwordSecurity.twoFactorSecret, encoding: 'base32', token: code, time: step * 30,
      });
  if (!valid) {
    await User.updateOne(filter, { $inc: { challengeAttempts: 1 } });
    throw new ValidationError('Invalid verification code');
  }
  const consume = await User.updateOne(
    { ...filter, ...(method === 'app' && { $or: [{ lastTotpStep: null }, { lastTotpStep: { $lt: step } }] }) },
    { $unset: { loginChallenge: 1, challengeAttempts: 1 }, ...(method === 'app' && { $set: { lastTotpStep: step } }) }
  );
  if (!consume.modifiedCount) throw new ValidationError('Invalid or expired challenge');
  return completeLogin(user, req, deviceInfo, true);
};

export const verifyTwoFactorApp = (tempToken: string, code: string, req?: any, deviceInfo?: any) =>
  verifyChallenge('app', tempToken, code, req, deviceInfo);

export const verifyTwoFactorEmail = (tempToken: string, code: string, req?: any, deviceInfo?: any) =>
  verifyChallenge('email', tempToken, code, req, deviceInfo);

export const resendTwoFactorEmailCode = async (tempToken: string) => {
  const { user, filter } = await getChallenge(tempToken, 'email');
  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(user.email, otp, 'login-2fa', filter.loginChallenge);
  await EmailService.sendTwoFactorEmailCode(user.email, otp);
  return { message: 'Verification code sent to email' };
};
