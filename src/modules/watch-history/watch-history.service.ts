import { ValidationError } from '../../shared/errors/app-error';
import { requireVisiblePost } from '../../shared/services/audience.service';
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
  if (typeof data?.postId !== 'string' || !/^[a-f0-9]{24}$/i.test(data.postId) ||
      (data.eventId !== undefined && (typeof data.eventId !== 'string' || !data.eventId.trim() || data.eventId.length > 128)) ||
      (data.completed !== undefined && typeof data.completed !== 'boolean') ||
      [data.progress, data.watchedSeconds].some(value => value !== undefined &&
        (!Number.isFinite(value) || value < 0 || value > 86_400)) ||
      (data.eventId && data.completed && !data.watchedSeconds)) throw new ValidationError('Invalid watch history event');
  await requireVisiblePost(userId, data.postId);
  const item = await WatchHistoryRepository.addToWatchHistory(userId, data);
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
