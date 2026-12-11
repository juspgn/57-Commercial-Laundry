import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import type { RequestHandler } from 'express';
import type { Role } from '@labahub/shared';
import type { Config } from './config';
import type { Queryable } from './db/db';
import { AppError } from './errors';

export interface AuthUser {
  id: string;
  full_name: string;
  role: Role;
  is_active: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      id?: string | number | object;
    }
  }
}

export interface TokenVerifier {
  verify(token: string): Promise<{ sub: string }>;
}

/**
 * Supabase access tokens: verified locally (no network round trip per request).
 * - New projects sign with asymmetric keys → verify against the project's JWKS endpoint.
 * - Legacy projects sign with the HS256 "JWT secret" → set SUPABASE_JWT_SECRET.
 */
export function createSupabaseVerifier(cfg: Pick<Config, 'SUPABASE_URL' | 'SUPABASE_JWT_SECRET'>): TokenVerifier {
  const issuer = `${cfg.SUPABASE_URL}/auth/v1`;
  const options = { issuer, audience: 'authenticated', clockTolerance: 30 };
  if (cfg.SUPABASE_JWT_SECRET) {
    const secret = new TextEncoder().encode(cfg.SUPABASE_JWT_SECRET);
    return {
      async verify(token) {
        const { payload } = await jwtVerify(token, secret, { ...options, algorithms: ['HS256'] });
        if (!payload.sub) throw new Error('token has no subject');
        return { sub: payload.sub };
      },
    };
  }
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return {
    async verify(token) {
      const { payload } = await jwtVerify(token, jwks, options);
      if (!payload.sub) throw new Error('token has no subject');
      return { sub: payload.sub };
    },
  };
}

/** Local demo/test tokens (HS256). Refused in production by loadConfig(). */
export function createDemoAuth(secret: string) {
  const key = new TextEncoder().encode(secret);
  const issuer = 'labahub-demo';
  return {
    async sign(sub: string, ttl = '12h'): Promise<string> {
      return new SignJWT({ role: 'authenticated' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(sub)
        .setIssuer(issuer)
        .setAudience('authenticated')
        .setIssuedAt()
        .setExpirationTime(ttl)
        .sign(key);
    },
    verifier: {
      async verify(token: string) {
        const { payload } = await jwtVerify(token, key, { issuer, audience: 'authenticated', algorithms: ['HS256'] });
        if (!payload.sub) throw new Error('token has no subject');
        return { sub: payload.sub };
      },
    } satisfies TokenVerifier,
  };
}

/** Verifies the Bearer token, then loads the role from `profiles` (never from user-editable metadata). */
export function authenticate(db: Queryable, verifier: TokenVerifier): RequestHandler {
  return async (req, _res, next) => {
    const match = (req.header('authorization') ?? '').match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    let sub: string;
    try {
      ({ sub } = await verifier.verify(match[1]));
    } catch {
      throw new AppError('UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
    }
    const { rows } = await db.query<AuthUser>(
      'select id, full_name, role, is_active from public.profiles where id = $1',
      [sub],
    );
    const user = rows[0];
    if (!user) throw new AppError('UNAUTHENTICATED', 'Account profile not found');
    if (!user.is_active) throw new AppError('FORBIDDEN', 'This account has been disabled');
    req.user = user;
    next();
  };
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    if (!roles.includes(req.user.role)) {
      throw new AppError('FORBIDDEN', `This action requires the ${roles.join(' or ')} role`);
    }
    next();
  };
}

export const currentUser = (req: { user?: AuthUser }): AuthUser => {
  if (!req.user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  return req.user;
};
