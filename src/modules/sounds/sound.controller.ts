import { Request, Response, NextFunction } from 'express';
import { soundService } from './sound.service';
import logger from '../../shared/logger';
import { Types } from 'mongoose';

export class SoundController {
  searchSounds = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await soundService.searchSounds(req.query as any, new Types.ObjectId((req as any).user.id));
      res.status(200).json({
        status: 'success',
        message: 'Sounds retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in searchSounds:', err);
      next(err);
    }
  };

  getTrending = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const limit = Number(req.query.limit) || 15;
      const sounds = await soundService.getTrending(limit, new Types.ObjectId((req as any).user.id));
      res.status(200).json({
        status: 'success',
        message: 'Trending sounds retrieved',
        data: { sounds },
      });
    } catch (err) {
      logger.error('Error in getTrending:', err);
      next(err);
    }
  };

  getSoundById = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sound = await soundService.getSoundById(req.params.id as string);
      if (!sound) {
        return res.status(404).json({
          status: 'error',
          message: 'Sound not found',
        });
      }
      if (!await soundService.canUse(sound, new Types.ObjectId((req as any).user.id))) {
        return res.status(404).json({ status: 'error', message: 'Sound not found' });
      }
      res.status(200).json({
        status: 'success',
        message: 'Sound details retrieved',
        data: { sound: { ...sound, owner: undefined } },
      });
    } catch (err) {
      logger.error('Error in getSoundById:', err);
      next(err);
    }
  };

  uploadOriginal = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      const sound = await soundService.uploadOriginalSound(new Types.ObjectId((req as any).user.id), file as Express.Multer.File, req.body);
      res.status(201).json({ status: 'success', message: 'Original sound uploaded', data: { sound } });
    } catch (err) {
      logger.error('Error uploading original sound:', err);
      next(err);
    }
  };
}

export const soundController = new SoundController();
