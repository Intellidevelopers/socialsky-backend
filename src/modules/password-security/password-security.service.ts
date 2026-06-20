import bcrypt from 'bcrypt';
import speakeasy from 'speakeasy';
import QRCode from 'qrcode';
import jwt from 'jsonwebtoken';
import * as PasswordSecurityRepository from './password-security.repository';
import * as AuthRepository from '../auth/auth.repository';
import * as DeviceManagementRepository from '../device-management/device-management.repository';
import { IDevice } from '../auth/auth.interface';
import { 
  ChangePasswordDTO, 
  EnableTwoFactorAppDTO, 
  EnableTwoFactorEmailDTO, 
  UpdateSecurityEmailsDTO 
} from './password-security.types';
import { OTPService } from '../../shared/services/otp.service';
import { EmailService } from '../../shared/services/email.service';
import { sendPushNotification } from '../../shared/services/push-notification.service';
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
  if (!user) throw new Error('User not found');

  const isMatch = await bcrypt.compare(data.currentPassword, user.password);
  if (!isMatch) throw new Error('Current password is incorrect');

  await PasswordSecurityRepository.changePassword(userId, data.newPassword);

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
  if (!user) throw new Error('User not found');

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
  if (!user) throw new Error('User not found');
  if (!user.passwordSecurity?.twoFactorSecret) throw new Error('2FA not set up');

  const verified = speakeasy.totp.verify({
    secret: user.passwordSecurity.twoFactorSecret,
    encoding: 'base32',
    token: data.code,
  });

  if (!verified) throw new Error('Invalid verification code');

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
  if (!user) throw new Error('User not found');

  const recipientEmail = email || user.email;
  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(recipientEmail, otp, '2fa-email');

  // Send email using our new service method
  await EmailService.sendTwoFactorEmailCode(recipientEmail, otp);

  return { message: 'Verification code sent to email' };
};

export const enableTwoFactorEmail = async (userId: string, data: EnableTwoFactorEmailDTO) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) throw new Error('User not found');

  const recipientEmail = data.email || user.email;
  const verified = await OTPService.verifyOTP(recipientEmail, data.code, '2fa-email', true);
  if (!verified) throw new Error('Invalid verification code');

  await PasswordSecurityRepository.updateTwoFactorSettings(userId, {
    twoFactorEnabled: true,
    twoFactorMethod: 'email',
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
  if (!user) throw new Error('User not found');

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
  if (!settings) throw new Error('User not found');
  return { settings };
};

export const updateSecurityEmails = async (userId: string, data: UpdateSecurityEmailsDTO) => {
  const user = await PasswordSecurityRepository.updateSecurityEmailSettings(userId, data);
  if (!user) throw new Error('User not found');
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

// Verify 2FA code for login (app method)
export const verifyTwoFactorApp = async (tempToken: string, code: string, req?: any, deviceInfo?: any) => {
  // Verify temp token
  const decoded: any = jwt.verify(tempToken, env.JWT.SECRET as string);
  if (decoded.type !== '2fa-temp') {
    throw new Error('Invalid token');
  }

  const user = await AuthRepository.findUserById(decoded.userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Verify TOTP code
  const verified = speakeasy.totp.verify({
    secret: user.passwordSecurity?.twoFactorSecret as string,
    encoding: 'base32',
    token: code,
  });

  if (!verified) {
    throw new Error('Invalid verification code');
  }

  // Generate final token
  const token = jwt.sign({ id: user._id, tokenVersion: user.tokenVersion }, env.JWT.SECRET as string, {
    expiresIn: env.JWT.EXPIRES_IN as any,
  });

  // Add device and send notifications
  const newDevice = await completeLogin(user, req, deviceInfo);

  return {
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      username: user.username,
    },
    token,
    device: newDevice ? {
      id: newDevice._id,
      deviceId: newDevice.deviceId,
      isActivated: newDevice.isActivated,
      isFirstDevice: newDevice.isFirstDevice,
    } : null,
  };
};

// Verify 2FA code for login (email method)
export const verifyTwoFactorEmail = async (tempToken: string, code: string, req?: any, deviceInfo?: any) => {
  // Verify temp token
  const decoded: any = jwt.verify(tempToken, env.JWT.SECRET as string);
  if (decoded.type !== '2fa-temp') {
    throw new Error('Invalid token');
  }

  const user = await AuthRepository.findUserById(decoded.userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Verify OTP
  const verified = await OTPService.verifyOTP(user.email, code, 'login-2fa', true);
  if (!verified) {
    throw new Error('Invalid verification code');
  }

  // Generate final token
  const token = jwt.sign({ id: user._id, tokenVersion: user.tokenVersion }, env.JWT.SECRET as string, {
    expiresIn: env.JWT.EXPIRES_IN as any,
  });

  // Add device and send notifications
  const newDevice = await completeLogin(user, req, deviceInfo);

  return {
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      username: user.username,
    },
    token,
    device: newDevice ? {
      id: newDevice._id,
      deviceId: newDevice.deviceId,
      isActivated: newDevice.isActivated,
      isFirstDevice: newDevice.isFirstDevice,
    } : null,
  };
};

// Resend 2FA email code
export const resendTwoFactorEmailCode = async (tempToken: string) => {
  // Verify temp token
  const decoded: any = jwt.verify(tempToken, env.JWT.SECRET as string);
  if (decoded.type !== '2fa-temp') {
    throw new Error('Invalid token');
  }

  const user = await AuthRepository.findUserById(decoded.userId);
  if (!user) {
    throw new Error('User not found');
  }

  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(user.email, otp, 'login-2fa');
  await EmailService.sendTwoFactorEmailCode(user.email, otp);

  return { message: 'Verification code sent to email' };
};

// Helper function to complete login after 2FA
const completeLogin = async (user: any, req?: any, deviceInfo?: any) => {
  // Detect device info from request
  const userAgent = req?.headers['user-agent'] || 'Unknown';
  const ipAddress = req?.ip || req?.socket?.remoteAddress || 'Unknown';
  
  let deviceType: IDevice['type'] = 'mobile';
  if (userAgent.toLowerCase().includes('iphone')) {
    deviceType = 'ios';
  } else if (userAgent.toLowerCase().includes('android')) {
    deviceType = 'android';
  } else if (userAgent.toLowerCase().includes('ipad') || userAgent.toLowerCase().includes('tablet')) {
    deviceType = 'tablet';
  } else if (userAgent.toLowerCase().includes('windows')) {
    deviceType = 'windows';
  } else if (userAgent.toLowerCase().includes('mac')) {
    deviceType = 'macos';
  } else if (userAgent.toLowerCase().includes('linux')) {
    deviceType = 'linux';
  } else if (userAgent.toLowerCase().includes('chrome') || userAgent.toLowerCase().includes('firefox') || userAgent.toLowerCase().includes('safari')) {
    deviceType = 'web';
  } else {
    deviceType = 'desktop';
  }

  const deviceData = deviceInfo || {};

  // Add device to user's devices
  let newDevice;
  try {
    newDevice = await DeviceManagementRepository.addDevice(user._id.toString(), {
      name: deviceData.name || 'Mobile Device',
      type: deviceData.type || deviceType,
      location: deviceData.location || 'Unknown Location',
      userAgent,
      ipAddress,
      lastActive: new Date(),
      deviceId: deviceData.deviceId,
      isCurrent: false,
      isActivated: false,
      isFirstDevice: false,
    }, true);
  } catch (err) {
    console.error('[LOGIN] Failed to add device:', err);
  }

  // Send Login Notifications (fire and forget)
  if (user.pushToken) {
    sendPushNotification(
      user.pushToken,
      'New Login Detected',
      'A new login was detected on your account. If this was not you, please secure your account.',
      { type: 'login' }
    ).catch(err => console.error('[LOGIN] Push notification error:', err));
  }

  // Send email alert (fire and forget)
  EmailService.sendLoginAlertEmail(user.email, 'Mobile App')
    .catch(err => console.error('[LOGIN] Email alert error:', err));

  // Log security event (fire and forget)
  if (user.passwordSecurity?.securityEmails?.loginAlerts) {
    PasswordSecurityRepository.createSecurityEmail(user._id.toString(), {
      title: 'New Login Detected',
      description: 'A new device logged into your account',
      type: 'alert',
    }).catch(err => console.error('[LOGIN] Security email log error:', err));
  }

  return newDevice;
};
