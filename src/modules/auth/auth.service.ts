import { audienceAllows } from '../privacy-safety/interactions';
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
import { IDevice, IUser } from './auth.interface';
import { User } from './auth.schema';
import { randomUUID } from 'node:crypto';
import { AuthenticationError, NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { visibleAuthorIds, filterPeople, idOf } from '../../shared/services/audience.service';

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
    throw new ValidationError('User already exists');
  }

  const user = await AuthRepository.createUser(userData);

  // Generate and send OTP
  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(user.email, otp, 'auth', String(user._id));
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

export const verifyOTP = async (email: string, otp: string, req?: Request) => {
  const pending = await User.findOne({ email, isEmailVerified: false, deletedAt: null, suspendedAt: null }, '_id');
  if (!pending || !(await OTPService.verifyOTP(email, otp, 'auth', String(pending._id)))) {
    throw new ValidationError('Invalid or expired OTP');
  }
  const user = await AuthRepository.markEmailAsVerified(email);
  if (!user) throw new ValidationError('Invalid or expired OTP');
  return completeLogin(user, req, req?.body.device, true);
};

export const resendOTP = async (email: string) => {
  const user = await AuthRepository.findUserByEmail(email);
  if (user && !user.isEmailVerified && !user.deletedAt && !user.suspendedAt) {
    const otp = OTPService.generateOTP();
    await OTPService.storeOTP(user.email, otp, 'auth', String(user._id));
    await EmailService.sendOTPEmail(user.email, otp);
  }
  return { message: 'If verification is pending, check your email' };
};

export const login = async (credentials: LoginDTO, req?: Request) => {
  const user = await AuthRepository.findUserByEmail(credentials.email);
  if (!user || user.deletedAt || user.suspendedAt || !(await bcrypt.compare(credentials.password, user.password))) {
    throw new ValidationError('Invalid credentials');
  }
  if (!user.isEmailVerified) return { requiresEmailVerification: true, email: user.email };
  if (user.passwordSecurity?.twoFactorEnabled) {
    const challenge = randomUUID();
    const method = user.passwordSecurity.twoFactorMethod;
    if (method === 'email') {
      const otp = OTPService.generateOTP();
      await OTPService.storeOTP(user.email, otp, 'login-2fa', challenge);
      await EmailService.sendTwoFactorEmailCode(user.email, otp);
    }
    await User.updateOne({ _id: user._id, tokenVersion: user.tokenVersion },
      { $set: { loginChallenge: challenge, challengeAttempts: 0 } });
    const tempToken = jwt.sign(
      { userId: user._id, type: '2fa-temp', challenge, method, tokenVersion: user.tokenVersion },
      env.JWT.SECRET, { expiresIn: '10m' }
    );
    return { requiresTwoFactor: true, twoFactorMethod: method, email: user.email, tempToken };
  }
  return completeLogin(user, req, credentials.device, false);
};

const deviceSummary = (device: IDevice) => ({
  id: String(device._id), name: device.name, type: device.type,
  isActivated: device.isActivated, isFirstDevice: device.isFirstDevice,
});

export const completeLogin = async (user: IUser, req: Request | undefined, info: LoginDTO['device'], verified: boolean) => {
  const id = String(user._id);
  const device = await DeviceManagementRepository.openSession(user, {
    name: info?.name || 'Mobile Device',
    type: info?.type || 'mobile',
    deviceId: info?.deviceId,
    userAgent: req?.headers['user-agent']?.slice(0, 300),
    ipAddress: req?.ip,
  }, verified);
  const sid = String(device._id);
  const token = jwt.sign({ id, sid, tokenVersion: user.tokenVersion }, env.JWT.SECRET, {
    expiresIn: env.JWT.EXPIRES_IN as any,
  });
  if (verified) notifyLogin(user);

  // A password alone only grants access to activation and logout.
  return {
    token,
    device: deviceSummary(device),
    user: verified ? profileFields(user) : { id, _id: id, email: user.email },
  };
};

const notifyLogin = (user: IUser) => {
  if (!user.passwordSecurity?.securityEmails?.loginAlerts) return;
  const alert = 'A new login was detected on your account. If this was not you, please secure your account.';
  if (user.pushToken) {
    sendPushNotification(user.pushToken, 'New Login Detected', alert, { type: 'login', recipientId: String(user._id) })
      .catch(() => console.warn('Login notification failed'));
  }
  EmailService.sendLoginAlertEmail(user.email, 'Mobile App').catch(() => console.warn('Login alert failed'));
  PasswordSecurityRepository.createSecurityEmail(String(user._id), {
    title: 'New Login Detected', description: alert, type: 'alert',
  }).catch(() => console.warn('Login audit failed'));
};

type PendingSession = { id: string; sid: string; activated: boolean };

export const resendActivation = async ({ id, sid, activated }: PendingSession) => {
  const user = await AuthRepository.findUserById(id);
  if (!user) throw new AuthenticationError();
  if (activated) return { activated, user: profileFields(user) };
  const otp = OTPService.generateOTP();
  await OTPService.storeOTP(user.email, otp, 'activation', sid);
  await EmailService.sendTwoFactorEmailCode(user.email, otp);
  return { activated: false };
};

export const activateDevice = async ({ id, sid, activated }: PendingSession, otp: string) => {
  const user = await AuthRepository.findUserById(id);
  if (!user) throw new AuthenticationError();
  if (!activated) {
    if (!(await OTPService.verifyOTP(user.email, otp, 'activation', sid))) throw new ValidationError('Invalid or expired OTP');
    await DeviceManagementRepository.activateDevice(id, sid);
    notifyLogin(user);
  }
  return { user: profileFields(user), activated: true };
};

export const forgotPassword = async (data: ForgotPasswordDTO) => {
  const user = await AuthRepository.findUserByEmail(data.email);
  if (user && user.isEmailVerified && !user.deletedAt && !user.suspendedAt) {
    const otp = OTPService.generateOTP();
    await OTPService.storeOTP(user.email, otp, 'password', String(user._id) + '/' + user.tokenVersion);
    await EmailService.sendPasswordResetOTPEmail(user.email, otp);
  }
  return { message: 'If the account exists, check your email for a code' };
};

export const verifyPasswordResetOTP = async (email: string, otp: string) => {
  const user = await AuthRepository.findUserByEmail(email);
  if (!user || !await OTPService.verifyOTP(user.email, otp, 'password', String(user._id) + '/' + user.tokenVersion)) {
    throw new ValidationError('Invalid or expired OTP');
  }
  const resetToken = jwt.sign({ userId: user._id, type: 'reset', tokenVersion: user.tokenVersion },
    env.JWT.SECRET, { expiresIn: '10m' });
  return { resetToken };
};

export const resetPassword = async ({ email, resetToken, password }: ResetPasswordDTO) => {
  const invalid = new ValidationError('Invalid or expired password reset');
  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(resetToken, env.JWT.SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch { throw invalid; }
  const user = await AuthRepository.findUserByEmail(email);
  if (claims.type !== 'reset' || !user || claims.userId !== String(user._id) ||
      claims.tokenVersion !== user.tokenVersion) throw invalid;
  await AuthRepository.updatePassword(String(user._id), password, claims.tokenVersion);
  return { message: 'Password reset successfully' };
};

export const registerPushToken = async (userId: string, pushToken: string) => {
  
  const user = await AuthRepository.updatePushToken(userId, pushToken);
  if (!user) {
    throw new Error('User not found');
  }
  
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
  files?: { profilePhoto?: Buffer }
) => {
  const existingUser = await AuthRepository.findUserById(userId);
  if (!existingUser) {
    throw new Error('User not found');
  }

  const wasProfileIncomplete = !existingUser.fullName || !existingUser.username;
  // Legacy clients may still submit this field. Do not persist a banner again.
  delete (profileData as any).coverImage;

  if (files?.profilePhoto) {
    const photoUrl = await uploadToCloudinary(files.profilePhoto, 'profile_photos');
    profileData.profilePhoto = photoUrl;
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
        { type: 'welcome', recipientId: String(user._id) }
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
      bio: user.bio,
      location: user.location,
      link1: user.link1 || user.link2 || null,
      interests: user.interests,
    },
  };
};

const profileFields = (user: IUser) => ({
  id: String(user._id), _id: user._id, email: user.email, isEmailVerified: user.isEmailVerified,
  fullName: user.fullName, username: user.username, profilePhoto: user.profilePhoto,
  bio: user.bio, location: user.location, link1: user.link1 || user.link2 || null,
  interests: user.interests, createdAt: user.createdAt,
});

export const getProfile = async (userId: string) => {
  const profile = await AuthRepository.findOwnProfile(userId);
  if (!profile) throw new NotFoundError('User not found');
  return {
    user: { ...profileFields(profile.user), hasStories: profile.hasStories },
    stats: profile.stats,
  };
};

export const getPublicProfile = async (userId: string, requestingUserId: string, anonymous: boolean = false) => {
  if (!(await visibleAuthorIds(requestingUserId, [userId])).has(userId)) throw new NotFoundError('User not found');
  const user = await User.findById(userId, 'fullName username profilePhoto bio location locationListed link1 link2 interests privacy.followingList privacy.likedVideos');
  if (!user) {
    const error: any = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  const [stats, likesCount, posts, isFollowing, hasStories] = await Promise.all([
    followService.getStats(userId),
    postService.getTotalLikes(new Types.ObjectId(userId)),
    postService.getUserPosts(new Types.ObjectId(userId), { page: 1, limit: 50 }, new Types.ObjectId(requestingUserId)),
    followService.isFollowing(requestingUserId, userId),
    storyRepository.hasActiveStories(new Types.ObjectId(userId))
  ]);

  const requestingUser = await User.findById(requestingUserId, 'storyNotificationsFrom');
  const storyNotificationsEnabled = requestingUser?.storyNotificationsFrom?.some(id => id.toString() === userId) || false;

  // Log profile view if not self-view
  if (!anonymous && requestingUserId && userId !== requestingUserId) {
    profileViewService.logView(new Types.ObjectId(requestingUserId), new Types.ObjectId(userId));
  }

  return { 
    user: {
      id: user._id,
      fullName: user.fullName,
      username: user.username,
      profilePhoto: user.profilePhoto,
      bio: user.bio,
      // Older records may contain a location without an explicit listing choice.
      ...(user.locationListed === true && user.location && {
        location: { city: user.location.city, state: user.location.state, country: user.location.country },
        locationLabel: [user.location.city, user.location.state, user.location.country].filter(Boolean).join(', '),
      }),
      link1: user.link1 || user.link2 || null,
      interests: user.interests,
      storyNotificationsEnabled,
      canViewFollowing: userId === requestingUserId || audienceAllows(user.privacy?.followingList, isFollowing),
      canViewLikedVideos: userId === requestingUserId || audienceAllows(user.privacy?.likedVideos ?? 'nobody', isFollowing),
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
    await DeviceManagementRepository.logoutDevice(userId, decoded.sid);
  }
  
  return { message: 'Logged out successfully' };
};

export const getViewers = async (userId: string) => {
  const viewers = await profileViewService.getProfileViews(new Types.ObjectId(userId));
  return filterPeople(userId, viewers, row => idOf(row.viewer));
};
