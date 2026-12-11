import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Direct Postgres connection (Supabase → Project Settings → Database → Connection string, pooler port 6543 or 5432). */
  DATABASE_URL: z.string().url().optional(),
  SUPABASE_URL: z.string().url().optional(),
  /** Legacy HS256 JWT secret. Leave empty to verify with the project's JWKS (asymmetric signing keys). */
  SUPABASE_JWT_SECRET: z.string().min(32).optional(),
  /** "supabase" (real JWTs) or "demo" (local PGlite demo; refused in production). */
  AUTH_MODE: z.enum(['supabase', 'demo']).default('supabase'),
  DEMO_JWT_SECRET: z.string().min(32).default('labahub-local-demo-secret-change-me-0123456789'),
  CORS_ORIGINS: z.string().default('http://localhost:8081,http://localhost:19006'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  PUSH_ENABLED: bool.default(false),
  EXPO_ACCESS_TOKEN: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Config = z.infer<typeof EnvSchema> & { corsOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // A blank line in .env ("SUPABASE_JWT_SECRET=") means "not set", not "set to empty".
  const given = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const parsed = EnvSchema.safeParse(given);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${lines}`);
  }
  const cfg = parsed.data;
  if (cfg.AUTH_MODE === 'demo' && cfg.NODE_ENV === 'production') {
    throw new Error('AUTH_MODE=demo is not allowed when NODE_ENV=production');
  }
  if (cfg.AUTH_MODE === 'supabase' && !cfg.SUPABASE_URL) {
    throw new Error('SUPABASE_URL is required when AUTH_MODE=supabase');
  }
  return { ...cfg, corsOrigins: cfg.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) };
}
