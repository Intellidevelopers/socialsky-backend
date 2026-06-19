export interface ChangePasswordDTO {
  currentPassword: string;
  newPassword: string;
}

export interface EnableTwoFactorAppDTO {
  code: string;
}

export interface EnableTwoFactorEmailDTO {
  email?: string;
  code: string;
}

export interface VerifyTwoFactorDTO {
  code: string;
  device?: {
    name?: string;
    type?: 'mobile' | 'desktop' | 'tablet' | 'ios' | 'android' | 'web' | 'windows' | 'macos' | 'linux';
    location?: string;
    deviceId?: string;
  };
}

export interface UpdateSecurityEmailsDTO {
  loginAlerts?: boolean;
  passwordChanges?: boolean;
  twoFactorChanges?: boolean;
  suspiciousActivity?: boolean;
}