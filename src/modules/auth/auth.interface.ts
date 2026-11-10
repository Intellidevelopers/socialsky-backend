import { Document, Types } from 'mongoose';

export interface IPrivacySettings {
  privateAccount: boolean;
  readReceipts: boolean;
  profileDiscovery: boolean;
}

export interface IPasswordSecurity {
  twoFactorEnabled: boolean;
  twoFactorMethod?: 'email' | 'app';
  twoFactorSecret?: string;
  securityEmails: {
    loginAlerts: boolean;
    passwordChanges: boolean;
    twoFactorChanges: boolean;
    suspiciousActivity: boolean;
  };
}

export interface IDevice {
  toObject?: any;
  _id: Types.ObjectId;
  name: string;
  type: 'mobile' | 'desktop' | 'tablet' | 'ios' | 'android' | 'web' | 'windows' | 'macos' | 'linux';
  location?: string;
  lastActive: Date;
  isCurrent: boolean;
  deviceId?: string;
  ipAddress?: string;
  userAgent?: string;
  isActivated: boolean;
  isFirstDevice: boolean;
}

export interface IWatchHistoryItem {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  watchedAt: Date;
  progress?: number;
}

export interface INotificationsSettings {
  pauseAll: boolean;
  likes: boolean;
  comments: boolean;
  mentions: boolean;
  newFollowers: boolean;
  directMessages: boolean;
}

export interface IContentPreferences {
  restrictedMode: boolean;
  autoCaptions: boolean;
  muteOnOpen: boolean;
  filterKeywords: string[];
  searchPreferences: {
    safeSearch: boolean;
    hideSensitiveContent: boolean;
    saveSearchHistory: boolean;
    showTrendingSearches: boolean;
    showPeopleSuggestions: boolean;
  };
}

export interface IUser extends Document {
  fullName?: string;
  username?: string;
  searchFullName?: string;
  searchUsername?: string;
  email: string;
  password: string;
  isEmailVerified: boolean;
  pushToken?: string;
  profilePhoto?: string;
  bio?: string;
  location?: {
    country: string;
    state: string;
    city?: string;
  };
  link1?: string;
  link2?: string;
  interests?: string[];
  storyNotificationsFrom?: Types.ObjectId[];
  blockedUsers?: Types.ObjectId[];
  dismissedSuggestions?: Types.ObjectId[];
  
  privacy: IPrivacySettings;
  passwordSecurity: IPasswordSecurity;
  devices: IDevice[];
  watchHistory: IWatchHistoryItem[];
  contentPreferences: IContentPreferences;
  notifications: INotificationsSettings;
  
  tokenVersion: number;
  
  createdAt: Date;
  updatedAt: Date;
}
