import { Response } from 'express';
import { AppError, ErrorCode, normalizeError } from '../errors/app-error';

export type ApiMeta = Record<string, unknown>;

export interface ApiSuccessEnvelope<T = unknown> {
  success: true;
  data: T;
  meta?: ApiMeta;
  message?: string;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta?: ApiMeta;
}

export const successEnvelope = <T>(
  data: T,
  meta?: ApiMeta,
  message?: string
): ApiSuccessEnvelope<T> => ({
  success: true,
  data,
  ...(meta ? { meta } : {}),
  ...(message ? { message } : {}),
});

export const errorEnvelope = (error: AppError, includeDetails = true): ApiErrorEnvelope => ({
  success: false,
  error: {
    code: error.code || ErrorCode.INTERNAL_ERROR,
    message: error.expose ? error.message : 'Internal Server Error',
    ...(includeDetails && error.expose && error.details ? { details: error.details } : {}),
  },
});

export const sendSuccess = <T>(
  res: Response,
  data: T,
  options: { statusCode?: number; meta?: ApiMeta; message?: string } = {}
) => res.status(options.statusCode ?? 200).json(successEnvelope(data, options.meta, options.message));

export const sendCreated = <T>(
  res: Response,
  data: T,
  options: { meta?: ApiMeta; message?: string } = {}
) => sendSuccess(res, data, { ...options, statusCode: 201 });

export const sendError = (res: Response, error: unknown) => {
  const normalized = normalizeError(error);
  return res.status(normalized.statusCode).json(errorEnvelope(normalized));
};

export const normalizeLegacyResponse = (body: unknown): unknown => {
  if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) return body;
  const payload = body as Record<string, any>;
  if (typeof payload.success === 'boolean') return payload;

  if (payload.status === 'success') {
    return {
      success: true,
      ...payload,
      ...(payload.meta
        ? { meta: payload.meta }
        : payload.pagination
          ? { meta: { pagination: payload.pagination } }
          : {}),
    };
  }

  if (payload.status === 'error') {
    return {
      success: false,
      ...payload,
      error: {
        code: payload.code || ErrorCode.INTERNAL_ERROR,
        message: payload.message || 'Request failed',
        ...(payload.details || payload.errors
          ? { details: payload.details || payload.errors }
          : {}),
      },
    };
  }

  return payload;
};
