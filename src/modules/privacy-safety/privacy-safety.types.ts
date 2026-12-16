import type { IPrivacySettings } from '../auth/auth.interface';

export type UpdatePrivacySettingsDTO = Partial<IPrivacySettings>;

export interface MuteWordDTO {
  word: string;
}

export interface BlockUserDTO {
  targetUserId?: string;
  userId?: string;
}

export interface UnblockUserDTO {
  targetUserId?: string;
  userId?: string;
}
