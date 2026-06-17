import * as ContentPreferencesRepository from './content-preferences.repository';
import { UpdateContentPreferencesDTO, FilterKeywordDTO } from './content-preferences.types';

export const getContentPreferences = async (userId: string) => {
  const preferences = await ContentPreferencesRepository.getContentPreferences(userId);
  if (!preferences) {
    throw new Error('User not found');
  }
  return { preferences };
};

export const updateContentPreferences = async (
  userId: string, 
  preferences: UpdateContentPreferencesDTO
) => {
  const updatedPreferences = await ContentPreferencesRepository.updateContentPreferences(
    userId, 
    preferences
  );
  if (!updatedPreferences) {
    throw new Error('User not found');
  }
  return { preferences: updatedPreferences };
};

export const addFilterKeyword = async (userId: string, { keyword }: FilterKeywordDTO) => {
  const keywords = await ContentPreferencesRepository.addFilterKeyword(userId, keyword);
  return { filterKeywords: keywords };
};

export const removeFilterKeyword = async (userId: string, { keyword }: FilterKeywordDTO) => {
  const keywords = await ContentPreferencesRepository.removeFilterKeyword(userId, keyword);
  return { filterKeywords: keywords };
};
