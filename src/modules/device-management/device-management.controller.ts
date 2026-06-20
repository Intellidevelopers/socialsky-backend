import { Request, Response, NextFunction } from 'express';
import * as DeviceManagementService from './device-management.service';

export const getDevices = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await DeviceManagementService.getDevices(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const addDevice = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await DeviceManagementService.addDevice(userId, req.body);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const logoutDevice = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const deviceId = req.params.deviceId as string;
    const result = await DeviceManagementService.logoutDevice(userId, deviceId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const logoutAllDevices = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await DeviceManagementService.logoutAllDevices(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const activateDevice = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const deviceId = req.params.deviceId as string;
    const result = await DeviceManagementService.activateDevice(userId, deviceId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};
