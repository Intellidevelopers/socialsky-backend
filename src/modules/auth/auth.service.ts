import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import * as AuthRepository from './auth.repository';
import * as PasswordSecurityRepository from '../password-security/password-security.repository';
import * as DeviceManagementRepository from '../device-management/device-management.repository';
import { RegisterDTO, LoginDTO, ForgotPasswordDTO, ResetPasswordDTO, UpdateProfileDTO } from './auth.types';
import { OTPService } from '../../shared/services/otp.service';
import { EmailService } from '../../shared/services/email.service';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import { env } from '../../config/env';
import cloudinary from '../../config/cloudinary';
import { postService } from '../posts/posts.service';
import { followService } from '../follow/follow.service';
import { storyRepository } from '../story/story.repository';
import { profileViewService } from '../profile-view/profile-view.service';
import { Types } from 'mongoose';
import { TokenBlacklistService } from '../../shared/services/token-blacklist.service';
import { Request } from 'express';
import { IDevice } from './auth.interface';

const generateToken = (id: string, tokenVersion: number) => {
  return jwt.sign({ id, tokenVersion }, env.JWT.SECRET as string, {
    expiresIn: env.JWT.EXPIRES_IN as any,
  });
};

const uploadToCloudinary = (fileBuffer: Buffer, folder: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(
      { folder },
      (error, result) => {
        if (error) return reject(error);
        resolve(result?.secure_url || '');
      }
    ).end(fileBuffer);
  });
};

export const register = async (userData: RegisterDTO) => {
  const existingUser = await AuthRepository.findUserByEmail(userData.email);
  if (existingUser) {
    throw new Error('User already exists');
  }

  const user = await AuthRepository.createUser(userData);

  // Generate and send OTP
  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(user.email, otp);
  await EmailService.sendOTPEmail(user.email, otp);

  return {
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      username: user.username,
      isEmailVerified: user.isEmailVerified,
    },
  };
};

export const verifyOTP = async (email: string, otp: string) => {
  const isValid = await OTPService.verifyOTP(email, otp);
  if (!isValid) {
    throw new Error('Invalid or expired OTP');
  }

  const user = await AuthRepository.markEmailAsVerified(email);
  if (!user) {
    throw new Error('User not found');
  }

  const token = generateToken(user._id.toString(), user.tokenVersion);

  return { 
    message: 'Email verified successfully',
    token,
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
    }
  };
};

export const resendOTP = async (email: string) => {
  const user = await AuthRepository.findUserByEmail(email);
  if (!user) {
    throw new Error('User not found');
  }

  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(email, otp);
  await EmailService.sendOTPEmail(email, otp);

  return { message: 'OTP resent successfully' };
};

export const login = async (credentials: LoginDTO, req?: Request) => {
  const user = await AuthRepository.findUserByEmail(credentials.email);
  if (!user) {
    throw new Error('Invalid credentials');
  }

  const isMatch = await bcrypt.compare(credentials.password, user.password);
  if (!isMatch) {
    throw new Error('Invalid credentials');
  }

  if (!user.isEmailVerified) {
    throw new Error('Please verify your email first');
  }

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

  // Use provided device info or defaults
  const deviceInfo = credentials.device || {};

  // Check if device or IP is known
  const deviceId = deviceInfo.deviceId;
  const isKnownDevice = deviceId && user.devices.some(d => d.deviceId === deviceId);
  const isKnownIp = user.devices.some(d => d.ipAddress === ipAddress);

  // If 2FA is enabled AND (unknown device OR unknown IP), trigger 2FA
  if (user.passwordSecurity?.twoFactorEnabled && (!isKnownDevice || !isKnownIp)) {
    // Send email 2FA code if method is email
    if (user.passwordSecurity.twoFactorMethod === 'email') {
      const otp = OTPService.generateOTP();
      await OTPService.storeOTP(user.email, otp, 'login-2fa');
      await EmailService.sendTwoFactorEmailCode(user.email, otp);
    }

    // Generate temp token for 2FA verification
    const tempToken = jwt.sign(
      { userId: user._id.toString(), type: '2fa-temp' },
      env.JWT.SECRET as string,
      { expiresIn: '10m' }
    );

    return {
      requiresTwoFactor: true,
      twoFactorMethod: user.passwordSecurity.twoFactorMethod,
      email: user.email,
      tempToken,
    };
  }

  const token = generateToken(user._id.toString(), user.tokenVersion);
  
  // Add/update device in user's devices
  let newDevice;
  try {
    newDevice = await DeviceManagementRepository.addDevice(user._id.toString(), {
      name: deviceInfo.name || 'Mobile Device',
      type: deviceInfo.type || deviceType,
      userAgent,
      ipAddress,
      lastActive: new Date(),
      deviceId: deviceInfo.deviceId,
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

export const forgotPassword = async (data: ForgotPasswordDTO) => {
  const user = await AuthRepository.findUserByEmail(data.email);
  if (!user) {
    const error: any = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(data.email, otp, 'password');
  await EmailService.sendPasswordResetOTPEmail(data.email, otp);

  return { message: 'Password reset OTP sent to your email' };
};

export const verifyPasswordResetOTP = async (email: string, otp: string) => {
  const isValid = await OTPService.verifyOTP(email, otp, 'password', false);
  if (!isValid) {
    const error: any = new Error('Invalid or expired OTP');
    error.statusCode = 400;
    throw error;
  }

  return { message: 'OTP verified successfully' };
};

export const resetPassword = async (data: ResetPasswordDTO) => {
  try {
    const isValid = await OTPService.verifyOTP(data.email, data.otp, 'password', true);
    if (!isValid) {
      const error: any = new Error('Invalid or expired OTP');
      error.statusCode = 400;
      throw error;
    }

    const user = await AuthRepository.findUserByEmail(data.email);
    if (!user) {
      const error: any = new Error('User not found');
      error.statusCode = 404;
      throw error;
    }

    await AuthRepository.updatePassword(user._id.toString(), data.password);

    return { message: 'Password reset successfully' };
  } catch (error: any) {
    if (!error.statusCode) error.statusCode = 500;
    throw error;
  }
};

export const registerPushToken = async (userId: string, pushToken: string) => {
  console.log(`[PUSH] Registering token for user ${userId}: ${pushToken}`);
  
  const user = await AuthRepository.updatePushToken(userId, pushToken);
  if (!user) {
    throw new Error('User not found');
  }
  
  console.log(`[PUSH] Token registered successfully`);
  return { message: 'Push token registered successfully' };
};

export const checkUsername = async (username: string) => {
  const user = await AuthRepository.findUserByUsername(username);
  const available = !user;
  
  const suggestions: string[] = [];
  if (!available) {
    // Generate suggestions
    const base = username.replace(/[0-9]/g, '');
    const now = new Date();
    const year = now.getFullYear();
    
    suggestions.push(`${username}${Math.floor(Math.random() * 1000)}`);
    suggestions.push(`${username}_${Math.floor(Math.random() * 100)}`);
    suggestions.push(`${username}${year}`);
    suggestions.push(`official${username}`);
    suggestions.push(`${base}_sky`);
  }

  return {
    available,
    suggestedUsernames: suggestions,
  };
};

export const updateProfile = async (
  userId: string, 
  profileData: UpdateProfileDTO, 
  files?: { profilePhoto?: Buffer; coverImage?: Buffer }
) => {
  const existingUser = await AuthRepository.findUserById(userId);
  if (!existingUser) {
    throw new Error('User not found');
  }

  const wasProfileIncomplete = !existingUser.fullName || !existingUser.username;

  if (files?.profilePhoto) {
    const photoUrl = await uploadToCloudinary(files.profilePhoto, 'profile_photos');
    profileData.profilePhoto = photoUrl;
  }

  if (files?.coverImage) {
    const coverUrl = await uploadToCloudinary(files.coverImage, 'cover_images');
    profileData.coverImage = coverUrl;
  }
  
  const user = await AuthRepository.updateProfile(userId, profileData);
  if (!user) {
    throw new Error('User not found');
  }

  // Send Welcome notifications if profile is now complete (fire and forget)
  if (wasProfileIncomplete && user.fullName && user.username) {
    EmailService.sendWelcomeEmail(user.email, user.fullName)
      .catch(err => console.error('[PROFILE] Welcome email error:', err));

    if (user.pushToken) {
      sendPushNotification(
        user.pushToken,
        'Welcome to SocialSky!',
        `Hey ${user.fullName}, your profile is all set. Welcome to the community!`,
        { type: 'welcome' }
      ).catch(err => console.error('[PROFILE] Welcome push error:', err));
    }
  }

  return {
    message: 'Profile updated successfully',
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      username: user.username,
      profilePhoto: user.profilePhoto,
      coverImage: user.coverImage,
      bio: user.bio,
      location: user.location,
      link1: user.link1,
      link2: user.link2,
      interests: user.interests,
    },
  };
};

export const getProfile = async (userId: string) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) {
    throw new Error('User not found');
  }
  const [stats, likesCount, hasStories] = await Promise.all([
    followService.getStats(userId),
    postService.getTotalLikes(new Types.ObjectId(userId)),
    storyRepository.hasActiveStories(new Types.ObjectId(userId))
  ]);
  return { 
    user: {
      ...user.toObject(),
      hasStories
    }, 
    stats: {
      ...stats,
      likesCount,
      isFollowing: false // Cannot follow oneself
    } 
  };
};

export const getPublicProfile = async (userId: string, requestingUserId: string, anonymous: boolean = false) => {
  const user = await AuthRepository.findUserById(userId);
  if (!user) {
    const error: any = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  const [stats, likesCount, posts, isFollowing, hasStories] = await Promise.all([
    followService.getStats(userId),
    postService.getTotalLikes(new Types.ObjectId(userId)),
    postService.getUserPosts(new Types.ObjectId(userId), { page: 1, limit: 50 }),
    followService.isFollowing(requestingUserId, userId),
    storyRepository.hasActiveStories(new Types.ObjectId(userId))
  ]);

  const requestingUser = await AuthRepository.findUserById(requestingUserId);
  const storyNotificationsEnabled = requestingUser?.storyNotificationsFrom?.some(id => id.toString() === userId) || false;

  // Log profile view if not self-view
  if (requestingUserId && userId !== requestingUserId) {
    profileViewService.logView(new Types.ObjectId(requestingUserId), new Types.ObjectId(userId));
  }

  return { 
    user: {
      id: user._id,
      fullName: user.fullName,
      username: user.username,
      profilePhoto: user.profilePhoto,
      coverImage: user.coverImage,
      bio: user.bio,
      location: user.location,
      link1: user.link1,
      link2: user.link2,
      interests: user.interests,
      storyNotificationsEnabled,
      hasStories
    },
    stats: {
      ...stats,
      likesCount,
      isFollowing
    },
    posts: posts.posts
  };
};

export const getPublicProfileByUsername = async (username: string, requestingUserId: string, anonymous: boolean = false) => {
  const user = await AuthRepository.findUserByUsername(username);
  if (!user) {
    const error: any = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  return getPublicProfile(user._id.toString(), requestingUserId, anonymous);
};

export const logout = async (token: string, userId: string) => {
  // Decode token to get expiry
  const decoded: any = jwt.decode(token);
  if (decoded && decoded.exp) {
    const now = Math.floor(Date.now() / 1000);
    const ttl = decoded.exp - now;
    if (ttl > 0) {
      await TokenBlacklistService.add(token, ttl);
    }
  }
  
  // Clear push token from user to prevent further notifications
  if (userId) {
    await AuthRepository.clearPushToken(userId);
  }
  
  return { message: 'Logged out successfully' };
};

export const getViewers = async (userId: string) => {
  return profileViewService.getProfileViews(new Types.ObjectId(userId));
};
