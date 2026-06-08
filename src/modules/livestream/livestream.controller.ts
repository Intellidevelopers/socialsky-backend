import { Request, Response, NextFunction } from 'express';
import { livestreamService } from './livestream.service';

const userIdFrom = (req: Request) => (req as any).user.id as string;
const paramIdFrom = (req: Request) => String(req.params.id);

export class LivestreamController {
  startLive = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.startLive(userIdFrom(req), req.body);
      res.status(201).json({ status: 'success', message: 'Live stream started', data: result });
    } catch (error) {
      next(error);
    }
  };

  getActiveLives = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.getActiveLives(req.query as any);
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  joinLive = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.joinLive(paramIdFrom(req), userIdFrom(req));
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  leaveLive = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.leaveLive(paramIdFrom(req), userIdFrom(req));
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  endLive = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.endLive(paramIdFrom(req), userIdFrom(req));
      res.json({ status: 'success', message: 'Live stream ended', data: result });
    } catch (error) {
      next(error);
    }
  };

  sendComment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.sendComment(paramIdFrom(req), userIdFrom(req), req.body.message);
      res.status(201).json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  getComments = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const comments = await livestreamService.listComments(paramIdFrom(req), Number(req.query.limit) || 50);
      res.json({ status: 'success', data: comments });
    } catch (error) {
      next(error);
    }
  };

  likeLive = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.likeLive(paramIdFrom(req), userIdFrom(req), req.body.count);
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  sendGift = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.sendGift(paramIdFrom(req), userIdFrom(req), req.body.giftId, req.body.quantity);
      res.status(201).json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  getLeaderboard = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.getLeaderboard(paramIdFrom(req), Number(req.query.limit) || 20);
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  moderate = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await livestreamService.moderate(paramIdFrom(req), userIdFrom(req), req.body);
      res.status(201).json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };
}

export const livestreamController = new LivestreamController();
