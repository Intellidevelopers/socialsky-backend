import type { MediaPreferences } from '../media-settings/media-settings.schema';
import { Document, Types } from 'mongoose';
import type { Wellbeing } from '../family-settings/family-settings.schema';

export type InteractionAudience = 'everyone' | 'followers' | 'nobody';

export interface IPrivacySettings {
  privateAccount: boolean;
  readReceipts: boolean;
  profileDiscovery: boolean;
  comments?: InteractionAudience;
  mentions?: InteractionAudience;
  messageRequests?: InteractionAudience;
  reuse?: boolean;
  downloads?: boolean;
  followingList?: InteractionAudience;
  likedVideos?: InteractionAudience;
  profileViews?: boolean;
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
  isFirstDevice: boolean;
}

export interface IWatchHistoryItem {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  watchedAt: Date;
  progress?: number;
}

export interface INotificationsSettings {
  bookmarks: boolean;
  creatorUpdates: boolean;
  liveUpdates: boolean;
  profileViews: boolean;
  pauseAll: boolean;
  likes: boolean;
  comments: boolean;
  mentions: boolean;
  newFollowers: boolean;
  directMessages: boolean;
}

export interface IContentPreferences {
  exploreRegion?: string | null;
  exploreLanguage?: string | null;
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
  locationListed?: boolean;
  defaultAudience?: 'public' | 'friends' | 'private';
  fullName?: string;
  username?: string;
  searchFullName?: string;
  searchUsername?: string;
  email: string;
  password: string;
  isEmailVerified: boolean;
  pushToken?: string;
  pushSessionId?: Types.ObjectId;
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
  wellbeing?: Wellbeing;
  passwordSecurity: IPasswordSecurity;
  devices: IDevice[];
  watchHistory: IWatchHistoryItem[];
  watchHistoryMigrated?: boolean;
  mediaPreferences?: Partial<MediaPreferences>;
  contentPreferences: IContentPreferences;
  notifications: INotificationsSettings;
  
  tokenVersion: number;
  staffCapabilities?: ('ads:moderate' | 'reports:moderate')[];
  suspendedAt?: Date;
  loginChallenge?: string;
  challengeAttempts?: number;
  lastTotpStep?: number;
  deletedAt?: Date;
  
  createdAt: Date;
  updatedAt: Date;
}
