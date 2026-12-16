import { ValidationError } from '../../shared/errors/app-error';
import { languageTags, regionTags } from './explore-choices';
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
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
    throw new ValidationError('Expected content preferences');
  }
  for (const [key, value] of Object.entries(preferences)) {
    if (key === 'exploreLanguage' || key === 'exploreRegion') {
      const choices = key === 'exploreLanguage' ? languageTags : regionTags;
      if (value !== null && (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(choices, value))) {
        throw new ValidationError('Invalid Explore preference');
      }
    } else if (key !== 'searchPreferences' && !['restrictedMode','autoCaptions','muteOnOpen','filterKeywords'].includes(key)) {
      throw new ValidationError('Invalid content preference');
    }
  }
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
