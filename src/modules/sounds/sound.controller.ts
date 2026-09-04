import { Request, Response, NextFunction } from 'express';
import { soundService } from './sound.service';
import logger from '../../shared/logger';

export class SoundController {
  searchSounds = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await soundService.searchSounds(req.query as any);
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
      const sounds = await soundService.getTrending(limit);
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
      res.status(200).json({
        status: 'success',
        message: 'Sound details retrieved',
        data: { sound },
      });
    } catch (err) {
      logger.error('Error in getSoundById:', err);
      next(err);
    }
  };
}

export const soundController = new SoundController();
