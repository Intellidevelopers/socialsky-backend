import { User } from './auth.schema';
import { RegisterDTO, UpdateProfileDTO } from './auth.types';

export const createUser = async (userData: RegisterDTO) => {
  const user = new User(userData);
  return user.save();
};

export const findUserByEmail = async (email: string) => {
  return User.findOne({ email });
};

export const findUserById = async (id: string) => {
  return User.findById(id);
};

export const findUserByResetToken = async (token: string) => {
  return User.findOne({
    passwordResetToken: token,
    passwordResetExpires: { $gt: Date.now() },
  });
};

export const markEmailAsVerified = async (email: string) => {
  return User.findOneAndUpdate({ email }, { isEmailVerified: true }, { new: true });
};

export const updatePushToken = async (userId: string, pushToken: string) => {
  return User.findByIdAndUpdate(userId, { pushToken }, { new: true });
};

export const updatePassword = async (userId: string, password: string) => {
  const user = await User.findById(userId);
  if (!user) return null;
  user.password = password;
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  return user.save();
};

export const updateProfile = async (userId: string, profileData: UpdateProfileDTO) => {
  return User.findByIdAndUpdate(userId, profileData, { new: true });
};

export const setResetToken = async (email: string, token: string, expires: Date) => {
  return User.findOneAndUpdate(
    { email },
    { passwordResetToken: token, passwordResetExpires: expires },
    { new: true }
  );
};
