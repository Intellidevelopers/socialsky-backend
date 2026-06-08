import { Request, Response, NextFunction } from 'express';
import { livestreamService } from '../livestream/livestream.service';

export class WalletController {
  getWallet = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const wallet = await livestreamService.getWallet((req as any).user.id);
      res.json({ status: 'success', data: wallet });
    } catch (error) {
      next(error);
    }
  };
}

export const walletController = new WalletController();
