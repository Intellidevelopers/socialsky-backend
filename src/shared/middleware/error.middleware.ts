import { NextFunction, Request, Response } from 'express';
import logger from '../logger';
import { errorEnvelope } from '../responses/api-response';
import { normalizeError } from '../errors/app-error';

export const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  if ((err as any)?.message === 'Request aborted' || req.destroyed) {
    logger.warn('request aborted before response completed', {
      requestId: (req as any).requestId,
      method: req.method,
      route: req.originalUrl,
    });
    return;
  }

  const normalized = normalizeError(err);

  if (normalized.statusCode >= 500) {
    logger.error('request failed', {
      requestId: (req as any).requestId,
      method: req.method,
      route: req.originalUrl,
      statusCode: normalized.statusCode,
      code: normalized.code,
      error: normalized.message,
      stack: normalized.stack,
    });
  } else {
    logger.warn('request rejected', {
      requestId: (req as any).requestId,
      method: req.method,
      route: req.originalUrl,
      statusCode: normalized.statusCode,
      code: normalized.code,
      error: normalized.message,
    });
  }

  res.status(normalized.statusCode).json(errorEnvelope(normalized));
};
