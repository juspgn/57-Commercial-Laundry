import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { authenticate, createDemoAuth, type TokenVerifier } from './auth';
import type { Config } from './config';
import type { Db } from './db/db';
import { z } from 'zod';
import { digitsOnly, MOBILE_RE } from '@labahub/shared';
import { AppError } from './errors';
import { errorHandler, parse } from './http';
import { catalogController } from './modules/catalog/catalog.controller';
import { ordersController } from './modules/orders/orders.controller';
import { apiRoutes } from './routes';

export interface AppDeps {
  db: Db;
  verifier: TokenVerifier;
  config: Config;
  logger: Logger;
  /** Only in AUTH_MODE=demo: enables POST /auth/demo-login for the seeded accounts. */
  demoAuth?: ReturnType<typeof createDemoAuth>;
}

/** Password of the seeded demo accounts (supabase/seed.sql). Local demo data only. */
export const DEMO_PASSWORD = 'LabaHub#2026';

const demoSignupSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter your full name').max(100),
  mobile: z.string().transform(digitsOnly).pipe(z.string().regex(MOBILE_RE, 'Mobile number must be 11 digits starting with 09')),
  email: z.email('Enter a valid email address').max(200),
  password: z.string().min(8, 'Use at least 8 characters').max(72),
});

export function createApp({ db, verifier, config, logger, demoAuth }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(pinoHttp({
    logger,
    genReqId: (req, res) => {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    autoLogging: config.NODE_ENV !== 'test',
    redact: ['req.headers.authorization', 'req.headers.cookie'],
  }));
  app.use(helmet());
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)),
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['Idempotent-Replayed', 'X-Request-Id'],
  }));
  app.use(express.json({ limit: '100kb' }));

  const tooMany = (_req: express.Request, res: express.Response) =>
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a minute and try again.' } });
  const limiter = rateLimit({ windowMs: 60_000, limit: config.RATE_LIMIT_PER_MINUTE, standardHeaders: 'draft-7', legacyHeaders: false, handler: tooMany });
  const strictLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler: tooMany });

  const api = express.Router();
  const catalog = catalogController(db);
  const orders = ordersController(db);

  // ----- Public -----
  api.get('/health', async (_req, res) => {
    await db.query('select 1');
    res.json({ data: { status: 'ok', time: new Date().toISOString() } });
  });
  api.get('/settings', catalog.settings);
  api.get('/services', catalog.services);
  api.get('/track/:code', strictLimiter, orders.track);

  if (demoAuth) {
    api.get('/auth/demo-accounts', async (_req, res) => {
      const { rows } = await db.query<{ data: unknown }>(
        `select coalesce(jsonb_agg(jsonb_build_object('email', u.email, 'full_name', p.full_name, 'role', p.role)
                 order by p.role desc, p.full_name), '[]'::jsonb) as data
           from public.profiles p join auth.users u on u.id = p.id where p.is_active`,
      );
      res.json({ data: rows[0]?.data ?? [] });
    });
    api.post('/auth/demo-login', strictLimiter, async (req, res) => {
      const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
      const { rows } = await db.query<{ id: string }>(
        `select p.id from public.profiles p join auth.users u on u.id = p.id
          where lower(u.email) = lower($1) and p.is_active
            and u.encrypted_password = extensions.crypt($2, u.encrypted_password)`,
        [String(email ?? ''), String(password ?? '')],
      );
      if (!rows[0]) throw new AppError('UNAUTHENTICATED', 'Wrong email or password');
      res.json({ data: { access_token: await demoAuth.sign(rows[0].id), token_type: 'bearer' } });
    });
    // Mirrors Supabase sign-up: insert into auth.users; the handle_new_user() trigger creates
    // the profile and ALWAYS assigns the Customer role (metadata cannot choose a role).
    api.post('/auth/demo-signup', strictLimiter, async (req, res) => {
      const body = parse(demoSignupSchema, req.body);
      const id = randomUUID();
      await db.transaction(async (tx) => {
        const { rows } = await tx.query('select 1 from auth.users where lower(email) = lower($1)', [body.email]);
        if (rows[0]) throw new AppError('VALIDATION_ERROR', 'An account with this email already exists', { email: 'Already registered' });
        await tx.query(
          `insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data)
           values ($1, 'authenticated', 'authenticated', lower($2), extensions.crypt($3, extensions.gen_salt('bf')), now(), $4::jsonb)`,
          [id, body.email, body.password, JSON.stringify({ full_name: body.full_name, mobile: body.mobile })],
        );
      });
      res.status(201).json({ data: { access_token: await demoAuth.sign(id), token_type: 'bearer' } });
    });
  }

  // ----- Signed in -----
  api.use(authenticate(db, verifier));
  api.use(apiRoutes(db));

  app.use('/api/v1', limiter, api);
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });
  app.use(errorHandler(logger));
  return app;
}
