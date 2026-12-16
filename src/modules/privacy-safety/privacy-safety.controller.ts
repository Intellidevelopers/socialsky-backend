import { Request, Response, NextFunction } from 'express';
import * as PrivacySafetyService from './privacy-safety.service';

export const getPrivacySettings = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.getPrivacySettings(userId);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const updatePrivacySettings = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.updatePrivacySettings(userId, req.body);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const getBlockedUsers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.getBlockedUsers(userId);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const blockUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.blockUser(userId, req.body);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const unblockUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.unblockUser(userId, req.body);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const getMutedWords = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.getMutedWords(userId);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const muteWord = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.muteWord(userId, req.body);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const unmuteWord = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PrivacySafetyService.unmuteWord(userId, req.body);
    res.set('Cache-Control', 'private,no-store').status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};
