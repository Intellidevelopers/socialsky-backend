import * as WatchHistoryRepository from './watch-history.repository';
import { AddToWatchHistoryDTO } from './watch-history.types';

export const getWatchHistory = async (
  userId: string, 
  limit?: number, 
  offset?: number
) => {
  const history = await WatchHistoryRepository.getWatchHistory(userId, limit, offset);
  return { history };
};

export const addToWatchHistory = async (
  userId: string, 
  data: AddToWatchHistoryDTO
) => {
  const item = await WatchHistoryRepository.addToWatchHistory(
    userId, 
    data.postId, 
    data.progress,
    data.watchedSeconds,
    data.completed
  );
  return { item };
};

export const removeFromWatchHistory = async (
  userId: string, 
  historyItemId: string
) => {
  const success = await WatchHistoryRepository.removeFromWatchHistory(
    userId, 
    historyItemId
  );
  return { success };
};

export const clearWatchHistory = async (userId: string) => {
  const success = await WatchHistoryRepository.clearWatchHistory(userId);
  return { success };
};
