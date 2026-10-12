import { NextFunction, Request, Response } from 'express';
import { normalizeLegacyResponse } from '../responses/api-response';

export const responseEnvelopeMiddleware = (
  _req: Request,
  res: Response,
  next: NextFunction
) => {
  const json = res.json.bind(res);

  res.json = ((body?: any) => json(normalizeLegacyResponse(body))) as Response['json'];

  next();
};
