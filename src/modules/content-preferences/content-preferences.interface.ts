import { IContentPreferences } from '../auth/auth.interface';

export interface IContentPreferencesRepository {
  getContentPreferences(userId: string): Promise<IContentPreferences | null>;
  updateContentPreferences(userId: string, preferences: Partial<IContentPreferences>): Promise<IContentPreferences | null>;
  addFilterKeyword(userId: string, keyword: string): Promise<string[]>;
  removeFilterKeyword(userId: string, keyword: string): Promise<string[]>;
}
