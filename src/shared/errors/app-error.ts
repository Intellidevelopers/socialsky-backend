export const ErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  AUTHORIZATION_FAILED: 'AUTHORIZATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  DATABASE_ERROR: 'DATABASE_ERROR',
  MEDIA_PROCESSING_ERROR: 'MEDIA_PROCESSING_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class AppError extends Error {
  statusCode: number;
  code: ErrorCode | string;
  details?: unknown;
  expose: boolean;

  constructor({
    code,
    message,
    statusCode = 500,
    details,
    expose = statusCode < 500,
  }: {
    code: ErrorCode | string;
    message: string;
    statusCode?: number;
    details?: unknown;
    expose?: boolean;
  }) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    this.expose = expose;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed', details?: unknown) {
    super({
      code: ErrorCode.VALIDATION_ERROR,
      message,
      statusCode: 400,
      details,
    });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required', details?: unknown) {
    super({
      code: ErrorCode.AUTHENTICATION_REQUIRED,
      message,
      statusCode: 401,
      details,
    });
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'You are not allowed to perform this action', details?: unknown) {
    super({
      code: ErrorCode.AUTHORIZATION_FAILED,
      message,
      statusCode: 403,
      details,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', details?: unknown) {
    super({
      code: ErrorCode.NOT_FOUND,
      message,
      statusCode: 404,
      details,
    });
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests', details?: unknown) {
    super({
      code: ErrorCode.RATE_LIMITED,
      message,
      statusCode: 429,
      details,
    });
  }
}

export const normalizeError = (error: unknown): AppError => {
  if (error instanceof AppError) return error;

  const candidate = error as any;
  if (candidate?.type === 'entity.parse.failed') return new ValidationError('Invalid JSON');
  if (candidate?.type === 'entity.too.large' || candidate?.name === 'MulterError') {
    const large = candidate.type === 'entity.too.large' || candidate.code === 'LIMIT_FILE_SIZE';
    return new AppError({ code: candidate.code || ErrorCode.VALIDATION_ERROR,
      statusCode: large ? 413 : 400, message: large ? 'Upload or request exceeds the size limit' : 'Invalid upload' });
  }
  const status = Number(candidate?.statusCode || candidate?.status);
  const statusCode = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
  const code =
    candidate?.code && typeof candidate.code === 'string' && candidate.code.length < 80
      ? candidate.code
      : statusCode === 404
        ? ErrorCode.NOT_FOUND
        : statusCode === 401
          ? ErrorCode.AUTHENTICATION_REQUIRED
          : statusCode === 403
            ? ErrorCode.AUTHORIZATION_FAILED
            : ErrorCode.INTERNAL_ERROR;

  return new AppError({
    code,
    message: candidate?.message || 'Internal Server Error',
    statusCode,

    expose: statusCode < 500,
  });
};
