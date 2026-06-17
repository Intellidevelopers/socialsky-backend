export interface UpdatePrivacySettingsDTO {
  privateAccount?: boolean;
  readReceipts?: boolean;
  profileDiscovery?: boolean;
}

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
