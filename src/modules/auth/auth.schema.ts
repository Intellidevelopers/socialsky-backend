import mongoose, { Schema } from 'mongoose';
import bcrypt from 'bcrypt';
import { IUser, IPrivacySettings, IPasswordSecurity, IDevice, IWatchHistoryItem, IContentPreferences, INotificationsSettings } from './auth.interface';
import { normalizeSearchText } from '../../shared/search/search-normalize';

const SALT_ROUNDS = 10;

const privacySettingsSchema = new Schema<IPrivacySettings>({
  privateAccount: { type: Boolean, default: false },
  readReceipts: { type: Boolean, default: true },
  profileDiscovery: { type: Boolean, default: true },
}, { _id: false });

const passwordSecuritySchema = new Schema<IPasswordSecurity>({
  twoFactorEnabled: { type: Boolean, default: false },
  twoFactorMethod: { type: String, enum: ['email', 'app'], default: null },
  twoFactorSecret: { type: String, default: null },
  securityEmails: {
    loginAlerts: { type: Boolean, default: true },
    passwordChanges: { type: Boolean, default: true },
    twoFactorChanges: { type: Boolean, default: true },
    suspiciousActivity: { type: Boolean, default: true },
  },
}, { _id: false });

const deviceSchema = new Schema<IDevice>({
  name: { type: String, required: true },
  type: { 
    type: String, 
    enum: ['mobile', 'desktop', 'tablet', 'ios', 'android', 'web', 'windows', 'macos', 'linux'], 
    required: true 
  },
  location: { type: String, default: null },
  lastActive: { type: Date, default: Date.now },
  isCurrent: { type: Boolean, default: false },
  deviceId: { type: String, default: null },
  ipAddress: { type: String, default: null },
  userAgent: { type: String, default: null },
  isActivated: { type: Boolean, default: false },
  isFirstDevice: { type: Boolean, default: false },
});

const watchHistoryItemSchema = new Schema<IWatchHistoryItem>({
  postId: { type: Schema.Types.ObjectId, ref: 'Post', required: true },
  watchedAt: { type: Date, default: Date.now },
  progress: { type: Number, default: 0 },
});

const contentPreferencesSchema = new Schema<IContentPreferences>({
  restrictedMode: { type: Boolean, default: false },
  autoCaptions: { type: Boolean, default: true },
  muteOnOpen: { type: Boolean, default: false },
  filterKeywords: { type: [String], default: [] },
  searchPreferences: {
    safeSearch: { type: Boolean, default: true },
    hideSensitiveContent: { type: Boolean, default: false },
    saveSearchHistory: { type: Boolean, default: true },
    showTrendingSearches: { type: Boolean, default: true },
    showPeopleSuggestions: { type: Boolean, default: true },
  },
}, { _id: false });

const notificationsSettingsSchema = new Schema<INotificationsSettings>({
  pauseAll: { type: Boolean, default: false },
  likes: { type: Boolean, default: true },
  comments: { type: Boolean, default: true },
  mentions: { type: Boolean, default: true },
  newFollowers: { type: Boolean, default: true },
  directMessages: { type: Boolean, default: true },
}, { _id: false });

const userSchema = new Schema<IUser>(
  {
    fullName: { type: String, default: null },
    username: { type: String, unique: true, sparse: true },
    searchFullName: { type: String, default: '', index: true },
    searchUsername: { type: String, default: '', index: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    isEmailVerified: { type: Boolean, default: false },
    pushToken: { type: String, default: null },
    profilePhoto: { type: String, default: null },
    bio: { type: String, default: null },
    location: {
      country: { type: String, default: null },
      state: { type: String, default: null },
      city: { type: String, default: null },
    },
    link1: { type: String, default: null },
    link2: { type: String, default: null },
    interests: { type: [String], default: [] },
    storyNotificationsFrom: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    blockedUsers: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    dismissedSuggestions: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    
    privacy: { type: privacySettingsSchema, default: () => ({}) },
    passwordSecurity: { type: passwordSecuritySchema, default: () => ({}) },
    devices: { type: [deviceSchema], default: [] },
    watchHistory: { type: [watchHistoryItemSchema], default: [] },
    contentPreferences: { type: contentPreferencesSchema, default: () => ({}) },
    notifications: { type: notificationsSettingsSchema, default: () => ({}) },
    tokenVersion: { type: Number, default: 1 },
  },
  { timestamps: true }
);

// Pre-save hook to hash password
userSchema.pre('save', async function () {
  this.searchFullName = normalizeSearchText(this.fullName);
  this.searchUsername = normalizeSearchText(this.username);

  if (!this.isModified('password')) return;
  try {
    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    this.password = await bcrypt.hash(this.password, salt);
  } catch (error: any) {
    throw error;
  }
});

userSchema.index({ searchUsername: 1, _id: 1 });
userSchema.index({ searchFullName: 1, _id: 1 });
userSchema.index({ isVerified: 1, followersCount: -1, _id: -1 });

export const User = mongoose.model<IUser>('User', userSchema);
