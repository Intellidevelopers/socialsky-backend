import { NextFunction, Request, Response } from 'express';
import logger from '../logger';
import { errorEnvelope } from '../responses/api-response';
import { normalizeError } from '../errors/app-error';

/**
 * Validation errors carry the offending field path, its request location and
 * the rule message — but express-validator also embeds the submitted `value`,
 * which can be a password, token or other secret. Only the safe parts are
 * logged; the value is never written to disk.
 */
const MAX_LOGGED_REJECTIONS = 20;

const describeRejections = (
  details: unknown
): Array<{ field?: string; location?: string; message: string }> | undefined => {
  if (!Array.isArray(details) || details.length === 0) return undefined;

  return details.slice(0, MAX_LOGGED_REJECTIONS).map((rawDetail) => {
    const detail = (rawDetail ?? {}) as { path?: unknown; location?: unknown; msg?: unknown };

    const described: { field?: string; location?: string; message: string } = {
      message: typeof detail.msg === 'string' ? detail.msg : String(detail.msg ?? 'Invalid value'),
    };

    if (typeof detail.path === 'string' && detail.path) described.field = detail.path;
    if (typeof detail.location === 'string') described.location = detail.location;

    return described;
  });
};

export const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  // An IncomingMessage is normally destroyed after express.json consumes it.
  // Only the response/socket tells us whether we can still reply.
  if (res.destroyed || res.writableEnded || req.socket?.destroyed || (req.aborted && !req.complete)) return;
  if (res.headersSent) return next(err);

  const normalized = normalizeError(err);
  const rejectedFields = describeRejections(normalized.details);

  if (normalized.statusCode >= 500) {
    logger.error('request failed', {
      requestId: (req as any).requestId,
      method: req.method,
      route: req.route?.path || 'unmatched',
      statusCode: normalized.statusCode,
      code: normalized.code,
    });
  } else {
    logger.warn('request rejected', {
      requestId: (req as any).requestId,
      method: req.method,
      route: req.route?.path || 'unmatched',
      statusCode: normalized.statusCode,
      code: normalized.code,
      error: normalized.message,
      // Attached when the error carries validation details (a 400
      // VALIDATION_ERROR), so the log names the rejected fields and rules
      // instead of only saying "Validation failed".
      ...(rejectedFields
        ? {
            rejectionCount: Array.isArray(normalized.details) ? normalized.details.length : 0,
            rejectedFields,
          }
        : {}),
    });
  }

  res.status(normalized.statusCode).json(errorEnvelope(normalized));
};
