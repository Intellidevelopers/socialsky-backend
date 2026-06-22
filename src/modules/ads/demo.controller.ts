import { Request, Response, NextFunction } from 'express';
import { seedDemoData } from './ads-demo-seeder';

export const seedDemoAdsData = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await seedDemoData();
    res.status(200).json({
      status: 'success',
      message: 'Demo ads data seeded successfully',
    });
  } catch (error) {
    next(error);
  }
};
