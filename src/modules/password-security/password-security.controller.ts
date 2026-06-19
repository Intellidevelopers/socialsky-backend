import { Request, Response, NextFunction } from 'express';
import * as PasswordSecurityService from './password-security.service';

export const changePassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.changePassword(userId, req.body);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const setupTwoFactorApp = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.setupTwoFactorApp(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const enableTwoFactorApp = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.enableTwoFactorApp(userId, req.body);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const sendTwoFactorEmailCode = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const { email } = req.body;
    const result = await PasswordSecurityService.sendTwoFactorEmailCode(userId, email);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const enableTwoFactorEmail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.enableTwoFactorEmail(userId, req.body);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const disableTwoFactor = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.disableTwoFactor(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const getSecuritySettings = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.getSecuritySettings(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const updateSecurityEmails = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.updateSecurityEmails(userId, req.body);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const getSecurityEmailsHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await PasswordSecurityService.getSecurityEmailsHistory(userId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

export const markSecurityEmailAsRead = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const emailId = req.params.emailId as string;
    const result = await PasswordSecurityService.markSecurityEmailAsRead(userId, emailId);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

// Verify 2FA app code
export const verifyTwoFactorApp = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tempToken, code, device } = req.body;
    const result = await PasswordSecurityService.verifyTwoFactorApp(tempToken, code, req, device);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

// Verify 2FA email code
export const verifyTwoFactorEmail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tempToken, code, device } = req.body;
    const result = await PasswordSecurityService.verifyTwoFactorEmail(tempToken, code, req, device);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};

// Resend 2FA email code
export const resendTwoFactorEmailCode = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tempToken } = req.body;
    const result = await PasswordSecurityService.resendTwoFactorEmailCode(tempToken);
    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    next(error);
  }
};