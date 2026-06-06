import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { reportService } from './reports.service';
import logger from '../../shared/logger';

export class ReportController {
  createReport = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const report = await reportService.createReport(new Types.ObjectId(userId), req.body);
      
      res.status(201).json({
        status: 'success',
        message: 'Report submitted successfully',
        data: report
      });
    } catch (err) {
      logger.error('Error in createReport:', err);
      next(err);
    }
  };

  getUserReports = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const reports = await reportService.getUserReports(new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        data: reports
      });
    } catch (err) {
      logger.error('Error in getUserReports:', err);
      next(err);
    }
  };
}

export const reportController = new ReportController();
