import { IUser } from './auth.interface';

export type RegisterDTO = Pick<IUser, 'email' | 'password'> & { fullName?: string; username?: string };
export type LoginDTO = Pick<IUser, 'email' | 'password'>;

export interface ForgotPasswordDTO {
  email: string;
}

export interface ResetPasswordDTO {
  email: string;
  otp: string;
  password: string;
}

export interface UpdateProfileDTO {
  fullName?: string;
  username?: string;
  profilePhoto?: string;
  coverImage?: string;
  bio?: string;
  location?: {
    country: string;
    state: string;
    city?: string;
  };
  link1?: string;
  link2?: string;
  interests?: string[];
}

export interface AuthResponse {
  user: Partial<IUser>;
  token: string;
}
