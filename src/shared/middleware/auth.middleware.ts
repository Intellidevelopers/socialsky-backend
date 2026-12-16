import { RequestHandler } from 'express';
import { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import { createSecretKey } from 'node:crypto';
import { env } from '../../config/env';
import { TokenBlacklistService } from '../services/token-blacklist.service';
import { User } from '../../modules/auth/auth.schema';
import { AppError, AuthenticationError, AuthorizationError } from '../errors/app-error';

// The signing key is fixed for the process. Never cache a verification,
// session decision, capability or revocation across requests.
const verificationKey = createSecretKey(Buffer.from(env.JWT.SECRET));

type Capability = 'ads:moderate' | 'reports:moderate';
type Claims = { id: string; sid: string; tokenVersion: number; exp: number };

// Return only the matching session's two fields even for a long device list.
// Filter the device list in MongoDB, before crossing the network.
export function sessionProjection(sid: string): Record<string, unknown> {
  return {
    tokenVersion: 1, deletedAt: 1, suspendedAt: 1, isEmailVerified: 1, staffCapabilities: 1,
    devices: { $map: {
      input: { $filter: {
        input: { $ifNull: ['$devices', []] }, as: 'device',
        cond: { $eq: ['$$device._id', new Types.ObjectId(sid)] },
      } },
      as: 'device', in: { _id: '$$device._id', isActivated: '$$device.isActivated' },
    } },
  };
}

export const verifySession = async (token: string, allowPending = false) => {
  let claims: Claims;
  try {
    claims = jwt.verify(token, verificationKey, { algorithms: ['HS256'] }) as Claims;
  } catch {
    throw new AuthenticationError();
  }
  const { id, sid, tokenVersion, exp } = claims;
  if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{24}$/.test(sid)
      || !Number.isSafeInteger(tokenVersion) || !Number.isFinite(exp)) {
    throw new AuthenticationError();
  }

  // Scope the lookup to session data, independent of watch history and profile size.
  const [revoked, user] = await Promise.all([
    TokenBlacklistService.has(token),
    User.findById(id, sessionProjection(sid), { lean: true }),
  ]).catch(() => {
    throw new AppError({ statusCode: 503, code: 'SESSION_UNAVAILABLE', message: 'Unable to check session. Try again.', expose: true });
  });
  const device = user?.devices?.find(item => String(item._id) === sid);
  // Lean reads omit schema defaults. Only a genuinely missing version
  // gets the historical default. Never accept a null or malformed version.
  const currentVersion = user?.tokenVersion === undefined ? 1 : user.tokenVersion;
  if (revoked || user?.isEmailVerified !== true || user.suspendedAt || user.deletedAt ||
      tokenVersion !== currentVersion || !device) {
    throw new AuthenticationError();
  }
  const activated = device.isActivated === true;
  if (!activated && !allowPending) {
    throw new AuthorizationError('Activate this device first');
  }
  return { id, sid, tokenVersion, exp, activated, capabilities: Array.isArray(user.staffCapabilities) ? user.staffCapabilities : [] };
};

const sessionMiddleware = (allowPending: boolean): RequestHandler => async (req, _res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return next(new AuthenticationError());
  try {
    (req as any).user = await verifySession(token, allowPending);
    (req as any).token = token;
    next();
  } catch (err) {
    next(err);
  }
};

export const authenticate = sessionMiddleware(false);
export const allowPendingDevice = sessionMiddleware(true);

export const requireCapability = (capability: Capability): RequestHandler => (req, _res, next) => {
  const user = (req as any).user;
  if (!user?.activated || !user.capabilities?.includes(capability)) return next(new AuthorizationError());
  next();
};

export const requireStaff = requireCapability('reports:moderate');
