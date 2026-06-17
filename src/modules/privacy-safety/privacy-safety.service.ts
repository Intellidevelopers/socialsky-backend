import * as PrivacySafetyRepository from './privacy-safety.repository';
import { UpdatePrivacySettingsDTO, MuteWordDTO, BlockUserDTO, UnblockUserDTO } from './privacy-safety.types';

export const getPrivacySettings = async (userId: string) => {
  const settings = await PrivacySafetyRepository.getPrivacySettings(userId);
  if (!settings) {
    throw new Error('User not found');
  }
  return { settings };
};

export const updatePrivacySettings = async (userId: string, settings: UpdatePrivacySettingsDTO) => {
  const updatedSettings = await PrivacySafetyRepository.updatePrivacySettings(userId, settings);
  if (!updatedSettings) {
    throw new Error('User not found');
  }
  return { settings: updatedSettings };
};

export const getBlockedUsers = async (userId: string) => {
  const blockedUsers = await PrivacySafetyRepository.getBlockedUsers(userId);
  return { blockedUsers };
};

export const blockUser = async (userId: string, { targetUserId, userId: bodyUserId }: BlockUserDTO) => {
  const actualTargetUserId = targetUserId || bodyUserId;
  if (!actualTargetUserId) {
    throw new Error('Either targetUserId or userId is required');
  }
  const blockedUsers = await PrivacySafetyRepository.blockUser(userId, actualTargetUserId);
  return { blockedUsers };
};

export const unblockUser = async (userId: string, { targetUserId, userId: bodyUserId }: UnblockUserDTO) => {
  const actualTargetUserId = targetUserId || bodyUserId;
  if (!actualTargetUserId) {
    throw new Error('Either targetUserId or userId is required');
  }
  const blockedUsers = await PrivacySafetyRepository.unblockUser(userId, actualTargetUserId);
  return { blockedUsers };
};

export const muteWord = async (userId: string, { word }: MuteWordDTO) => {
  const mutedWords = await PrivacySafetyRepository.muteWord(userId, word);
  return { mutedWords };
};

export const unmuteWord = async (userId: string, { word }: MuteWordDTO) => {
  const mutedWords = await PrivacySafetyRepository.unmuteWord(userId, word);
  return { mutedWords };
};

export const getMutedWords = async (userId: string) => {
  const mutedWords = await PrivacySafetyRepository.getMutedWords(userId);
  return { mutedWords };
};
