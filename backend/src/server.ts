// Production entry point: Supabase Postgres + Supabase Auth JWTs.
import { pino } from 'pino';
import { createApp } from './app';
import { createDemoAuth, createSupabaseVerifier } from './auth';
import { loadConfig } from './config';
import { createPgDb } from './db/db';
import { startPushWorker } from './push';

// backend/.env (see .env.example) when present; real servers set the variables directly,
// and variables already in the environment always win over the file.
try {
  process.loadEnvFile();
} catch {
  // no .env file
}
const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL, redact: ['req.headers.authorization'] });

if (!config.DATABASE_URL) {
  logger.fatal('DATABASE_URL is required (Supabase → Project Settings → Database → Connection string)');
  process.exit(1);
}

const db = createPgDb(config.DATABASE_URL);
const demoAuth = config.AUTH_MODE === 'demo' ? createDemoAuth(config.DEMO_JWT_SECRET) : undefined;
const verifier = demoAuth ? demoAuth.verifier : createSupabaseVerifier(config);
const app = createApp({ db, verifier, config, logger, demoAuth });

const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, auth: config.AUTH_MODE }, '57 Commercial Laundry API listening');
});
const stopPush = config.PUSH_ENABLED ? startPushWorker(db, logger, config.EXPO_ACCESS_TOKEN) : () => undefined;

function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  stopPush();
  server.close(() => {
    db.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
