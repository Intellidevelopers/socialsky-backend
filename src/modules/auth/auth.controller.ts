import { Request, Response, NextFunction } from 'express';
import * as AuthService from './auth.service';

export const register = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await AuthService.register(req.body);
    res.status(201).json({
      status: 'success',
      message: 'Registration successful. Please check your email for the verification code.',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const verifyOTP = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, otp } = req.body;
    const result = await AuthService.verifyOTP(email, otp);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const resendOTP = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email } = req.body;
    const result = await AuthService.resendOTP(email);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await AuthService.login(req.body, req);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await AuthService.forgotPassword(req.body);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await AuthService.resetPassword(req.body);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const verifyPasswordResetOTP = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, otp } = req.body;
    const result = await AuthService.verifyPasswordResetOTP(email, otp);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const registerPushToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { pushToken } = req.body;
    const userId = (req as any).user.id;
    
    console.log('[PUSH-TOKEN-ENDPOINT] Received:', { userId, pushToken });
    
    const result = await AuthService.registerPushToken(userId, pushToken);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const updateProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    
    const profilePhotoBuffer = files?.profilePhoto?.[0]?.buffer;
    const coverImageBuffer = files?.coverImage?.[0]?.buffer;
    
    // Handle interests if sent as a string (common in multipart/form-data)
    if (typeof req.body.interests === 'string') {
      try {
        req.body.interests = JSON.parse(req.body.interests);
      } catch (e) {
        // If it's not a JSON string, keep it as is or handle error
      }
    }

    // Handle location if sent as a string
    if (typeof req.body.location === 'string' && req.body.location.trim() !== '') {
      try {
        req.body.location = JSON.parse(req.body.location);
      } catch (e) {
        // If it's not a JSON string, keep it as is or handle error
      }
    }

    const result = await AuthService.updateProfile(userId, req.body, {
      profilePhoto: profilePhotoBuffer,
      coverImage: coverImageBuffer,
    });
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await AuthService.getProfile(userId);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getPublicProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.params.userId as string;
    const requestingUserId = (req as any).user?.id as string;
    const anonymous = req.query.anonymous === 'true';
    
    const result = await AuthService.getPublicProfile(userId, requestingUserId, anonymous);

    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getPublicProfileByUsername = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const username = req.params.username as string;
    const requestingUserId = (req as any).user?.id as string;
    const anonymous = req.query.anonymous === 'true';
    
    const result = await AuthService.getPublicProfileByUsername(username, requestingUserId, anonymous);

    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const checkUsername = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { username } = req.query;
    if (!username) {
      throw new Error('Username is required');
    }
    const result = await AuthService.checkUsername(username as string);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = (req as any).token;
    const userId = (req as any).user.id;
    const result = await AuthService.logout(token, userId);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getViewers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.id;
    const result = await AuthService.getViewers(userId);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};