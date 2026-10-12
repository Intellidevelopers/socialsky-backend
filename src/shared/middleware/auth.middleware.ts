import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { TokenBlacklistService } from '../services/token-blacklist.service';
import { User } from '../../modules/auth/auth.schema';
import { AuthenticationError } from '../errors/app-error';
import logger from '../logger';

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AuthenticationError('Unauthorized: No token provided'));
  }

  const token = authHeader.split(' ')[1];

  try {
    const isBlacklisted = await TokenBlacklistService.has(token);
    if (isBlacklisted) {
      return next(new AuthenticationError('Unauthorized: Token has been invalidated'));
    }

    const decoded = jwt.verify(token, env.JWT.SECRET) as { id: string; tokenVersion?: number };
    logger.debug('authenticated request token', {
      requestId: (req as any).requestId,
      userId: decoded.id,
    });
    
    // Fetch user from DB to check token version
    const user = await User.findById(decoded.id);
    if (!user) {
      return next(new AuthenticationError('Unauthorized: User not found'));
    }

    // Check if token version matches
    if (decoded.tokenVersion !== undefined && decoded.tokenVersion !== user.tokenVersion) {
      return next(new AuthenticationError('Unauthorized: Session expired'));
    }

    (req as any).user = decoded;
    (req as any).token = token; // Store token for logout
    next();
  } catch (error) {
    return next(new AuthenticationError('Unauthorized: Invalid or expired token'));
  }
};
