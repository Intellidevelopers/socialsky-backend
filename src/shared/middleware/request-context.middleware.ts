import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import logger from '../logger';
import { recordApiRequest } from '../metrics/api.metrics';

export const requestContextMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const incomingRequestId = req.header('x-request-id');
  const requestId = incomingRequestId || crypto.randomUUID();
  const startedAt = process.hrtime.bigint();

  (req as any).requestId = requestId;
  res.setHeader('x-request-id', requestId);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const userId = (req as any).user?.id;
    const roundedDurationMs = Number(durationMs.toFixed(2));

    recordApiRequest({
      method: req.method,
      route: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: roundedDurationMs,
    });

    logger.http('request completed', {
      requestId,
      userId,
      method: req.method,
      route: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: roundedDurationMs,
    });
  });

  next();
};
