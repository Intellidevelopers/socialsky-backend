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

export const findUserByUsername = async (username: string) => {
  return User.findOne({ username });
};

export const markEmailAsVerified = async (email: string) => {
  return User.findOneAndUpdate({ email }, { isEmailVerified: true }, { returnDocument: 'after' });
};

export const updatePushToken = async (userId: string, pushToken: string) => {
  console.log('[REPO] updatePushToken called with:', { userId, pushToken });
  
  const user = await User.findByIdAndUpdate(
    userId, 
    { pushToken }, 
    { returnDocument: 'after' }
  );
  
  if (user) {
    console.log('[REPO] Token updated successfully:', {
      userId: user._id,
      pushToken: user.pushToken,
    });
  } else {
    console.error('[REPO] User not found:', userId);
  }
  
  return user;
};

export const updatePassword = async (userId: string, password: string) => {
  const user = await User.findById(userId);
  if (!user) return null;
  user.password = password;
  return user.save();
};

export const updateProfile = async (userId: string, profileData: UpdateProfileDTO) => {
  return User.findByIdAndUpdate(userId, profileData, { returnDocument: 'after' });
};

export const findUsersByIds = async (ids: string[]) => {
  return User.find({ _id: { $in: ids } });
};