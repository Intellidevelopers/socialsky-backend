import { IWatchHistoryItem } from '../auth/auth.interface';

export interface IWatchHistoryRepository {
  getWatchHistory(userId: string, limit?: number, offset?: number): Promise<IWatchHistoryItem[]>;
  addToWatchHistory(userId: string, postId: string, progress?: number): Promise<IWatchHistoryItem>;
  removeFromWatchHistory(userId: string, historyItemId: string): Promise<boolean>;
  clearWatchHistory(userId: string): Promise<boolean>;
}
