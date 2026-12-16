import { Request, Response, NextFunction } from 'express';
import { validationResult, ValidationChain, matchedData } from 'express-validator';
import { ValidationError } from '../errors/app-error';

/**
 * Express 5 exposes `req.query` as a getter (`Object.defineProperty` with
 * `configurable: true`, no setter and no caching) that re-parses the query
 * string on *every* access, returning a brand new object each time.
 *
 * express-validator writes sanitized values back onto the request with
 * `_.set(req[location], path, value)`. Against that getter the write lands on a
 * throwaway object, so every query sanitizer — `.toInt()`, `.default()`,
 * `.trim()`, `.customSanitizer()` — was silently discarded. That is why `limit`
 * and `page` reached the controllers as raw strings ("20", "50", "1") and why
 * the schemas' pagination defaults never applied.
 *
 * Replacing the getter with a plain own data property before the chains run
 * makes the write-back stick for the rest of the request. `req.body` and
 * `req.params` are already plain writable properties, so only `query` needs it.
 */
const materializeQuery = (req: Request): void => {
  const descriptor = Object.getOwnPropertyDescriptor(req, 'query');

  // Already materialized (either an own data property, or a request object that
  // never had the Express getter, e.g. in unit tests).
  if (descriptor && !descriptor.get) return;

  const parsed = req.query;

  // Copy into a null-prototype object to keep the same hardening Express's own
  // query parser gives `req.query`, while making it a plain writable property.
  Object.defineProperty(req, 'query', {
    value: Object.assign(Object.create(null), parsed && typeof parsed === 'object' ? parsed : {}),
    writable: true,
    enumerable: true,
    configurable: true,
  });
};

export const validate = (validations: ValidationChain[]) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    materializeQuery(req);

    for (const validation of validations) {
      await validation.run(req);
    }

    const errors = validationResult(req);
    if (errors.isEmpty()) {
      // Flush sanitized / defaulted query params back into req.query so that
      // downstream handlers (and tests) see the processed values directly on
      // req.query rather than having to call matchedData() themselves.
      const sanitized = matchedData(req, { locations: ['query'] });
      Object.assign(req.query, sanitized);
      return next();
    }

    return next(new ValidationError('Validation failed', errors.array().map(error =>
      error.type === 'field'
        ? { type: error.type, path: error.path, location: error.location, msg: error.msg }
        : { type: error.type, msg: 'Invalid value' }
    )));
  };
};
