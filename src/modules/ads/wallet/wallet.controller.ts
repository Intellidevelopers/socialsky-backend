import { Request, Response, NextFunction } from 'express';
import * as WalletService from './wallet.service';

export const getWallet = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const wallet = await WalletService.getWallet(userId);
    res.status(200).json({ status: 'success', data: wallet });
  } catch (error) {
    next(error);
  }
};

export const getWalletTransactions = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const transactions = await WalletService.getWalletTransactions(userId, { page, limit });
    res.status(200).json({ status: 'success', data: transactions });
  } catch (error) {
    next(error);
  }
};

export const initiateWalletFunding = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const result = await WalletService.initiateWalletFunding(userId, req.body);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const verifyWalletFunding = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { reference } = req.params;
    const result = await WalletService.verifyWalletFunding(userId, reference as string);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};
