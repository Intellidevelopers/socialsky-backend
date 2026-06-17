import { IPrivacySettings } from '../auth/auth.interface';

export interface IPrivacySafetyRepository {
  getPrivacySettings(userId: string): Promise<IPrivacySettings | null>;
  updatePrivacySettings(userId: string, settings: Partial<IPrivacySettings>): Promise<IPrivacySettings | null>;
  blockUser(currentUserId: string, targetUserId: string): Promise<any>;
  unblockUser(currentUserId: string, targetUserId: string): Promise<any>;
  getBlockedUsers(userId: string): Promise<any[]>;
  muteWord(userId: string, word: string): Promise<any>;
  unmuteWord(userId: string, word: string): Promise<any>;
  getMutedWords(userId: string): Promise<string[]>;
}
