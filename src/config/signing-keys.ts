import { randomBytes } from 'node:crypto';

export function signingKeys(config: NodeJS.ProcessEnv) {
  const production = config.NODE_ENV === 'production';
  function signingKey(name: 'JWT_SECRET' | 'JWT_REFRESH_SECRET') {
    const value = config[name]?.trim();
    if (production && (!value || value.length < 32 || new Set(value).size < 10)) {
      throw new Error(name + ' must be a strong, independently generated secret of at least 32 characters');
    }
    return value || randomBytes(48).toString('base64url');
  }
  const secret = signingKey('JWT_SECRET');
  const refreshSecret = signingKey('JWT_REFRESH_SECRET');
  if (production && secret === refreshSecret) throw new Error('Use separate signing and refresh secrets');
  return { secret, refreshSecret };
}
