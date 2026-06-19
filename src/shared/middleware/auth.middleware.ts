import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { TokenBlacklistService } from '../services/token-blacklist.service';
import { User } from '../../modules/auth/auth.schema';

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      status: 'error',
      message: 'Unauthorized: No token provided',
    });
  }

  const token = authHeader.split(' ')[1];

  try {
    const isBlacklisted = await TokenBlacklistService.has(token);
    if (isBlacklisted) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized: Token has been invalidated',
      });
    }

    const decoded = jwt.verify(token, env.JWT.SECRET) as { id: string; tokenVersion?: number };
    console.log(`Authenticated user ID: ${decoded.id}`);
    
    // Fetch user from DB to check token version
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized: User not found',
      });
    }

    // Check if token version matches
    if (decoded.tokenVersion !== undefined && decoded.tokenVersion !== user.tokenVersion) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized: Session expired',
      });
    }

    (req as any).user = decoded;
    (req as any).token = token; // Store token for logout
    next();
  } catch (error) {
    return res.status(401).json({
      status: 'error',
      message: 'Unauthorized: Invalid or expired token',
    });
  }
};
