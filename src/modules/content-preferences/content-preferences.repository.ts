import { User } from '../auth/auth.schema';
import { IContentPreferences } from '../auth/auth.interface';
import { UpdateContentPreferencesDTO } from './content-preferences.types';

export const getContentPreferences = async (userId: string): Promise<IContentPreferences | null> => {
  const user = await User.findById(userId, 'contentPreferences');
  return user?.contentPreferences || null;
};

export const updateContentPreferences = async (
  userId: string, 
  preferences: UpdateContentPreferencesDTO
): Promise<IContentPreferences | null> => {
  const updateData: any = {};
  for (const [key, value] of Object.entries(preferences)) {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      // Nested object like searchPreferences
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        updateData[`contentPreferences.${key}.${nestedKey}`] = nestedValue;
      }
    } else {
      updateData[`contentPreferences.${key}`] = value;
    }
  }
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: updateData },
    { returnDocument: 'after', projection: { contentPreferences: 1 }, runValidators: true }
  );
  return user?.contentPreferences || null;
};

export const addFilterKeyword = async (userId: string, keyword: string): Promise<string[]> => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $addToSet: { 'contentPreferences.filterKeywords': keyword } },
    { returnDocument: 'after', projection: { contentPreferences: 1 }, runValidators: true }
  );
  return user?.contentPreferences?.filterKeywords || [];
};

export const removeFilterKeyword = async (userId: string, keyword: string): Promise<string[]> => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $pull: { 'contentPreferences.filterKeywords': keyword } },
    { returnDocument: 'after', projection: { contentPreferences: 1 }, runValidators: true }
  );
  return user?.contentPreferences?.filterKeywords || [];
};
