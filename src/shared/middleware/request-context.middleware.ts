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
  const requestId = incomingRequestId && /^[A-Za-z0-9._-]{1,96}$/.test(incomingRequestId)
    ? incomingRequestId : crypto.randomUUID();
  const startedAt = process.hrtime.bigint();

  (req as any).requestId = requestId;
  res.setHeader('x-request-id', requestId);

  let recorded = false;
  const record = (statusCode: number) => {
    if (recorded) return;
    recorded = true;
    const route = req.route?.path ? (req.baseUrl || '') + req.route.path : '/unmatched';
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const userId = (req as any).user?.id;
    const roundedDurationMs = Number(durationMs.toFixed(2));

    recordApiRequest({
      method: req.method,
      route,
      statusCode,
      durationMs: roundedDurationMs,
    });

    logger.http(statusCode === 499 ? 'request aborted' : 'request completed', {
      requestId,
      userId,
      method: req.method,
      route,
      statusCode,
      durationMs: roundedDurationMs,
    });
  };
  res.once('finish', () => record(res.statusCode));
  res.once('close', () => record(res.writableFinished ? res.statusCode : 499));

  next();
};
