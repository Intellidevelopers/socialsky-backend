import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { searchService } from './search.service';

export class SearchController {
  search = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await searchService.search(
        new Types.ObjectId((req as any).user.id),
        String(req.query.q || ''),
        Number(req.query.limit) || 10,
        req.query.record !== 'false'
      );
      res.status(200).json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  };

  autocomplete = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await searchService.autocomplete(new Types.ObjectId((req as any).user.id), String(req.query.q || ''), Number(req.query.limit) || 8);
      res.status(200).json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  };

  trending = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await searchService.trending(
        new Types.ObjectId((req as any).user.id),
        10
      );
      res.status(200).json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  };

  recent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const searches = await searchService.recent(new Types.ObjectId((req as any).user.id), Number(req.query.limit) || 20);
      res.status(200).json({ status: 'success', data: { searches } });
    } catch (error) {
      next(error);
    }
  };

  clearRecent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await searchService.clearRecent(new Types.ObjectId((req as any).user.id));
      res.status(200).json({ status: 'success', message: 'Recent searches cleared' });
    } catch (error) {
      next(error);
    }
  };
}

export const searchController = new SearchController();
