// Offline demo: the real API on an in-process PostgreSQL (PGlite) loaded with the same
// migrations + seed as Supabase. No cloud account, Docker or internet needed — useful for
// development, the capstone defense, and when the venue Wi-Fi is unreliable.
//   npm run dev:demo            → fresh demo data on every start
//   DEMO_DATA_DIR=.demo-db …    → keep data between restarts
import { pino } from 'pino';
import { createApp, DEMO_PASSWORD } from './app';
import { createDemoAuth } from './auth';
import { loadConfig } from './config';
import { createPgliteDb } from './db/pglite-db';

const config = loadConfig({ ...process.env, AUTH_MODE: 'demo', CORS_ORIGINS: process.env.CORS_ORIGINS ?? '*' });
const logger = pino({ level: config.LOG_LEVEL });

const started = Date.now();
const db = await createPgliteDb({ dataDir: process.env.DEMO_DATA_DIR });
const demoAuth = createDemoAuth(config.DEMO_JWT_SECRET);
const app = createApp({ db, verifier: demoAuth.verifier, config, logger, demoAuth });

app.listen(config.PORT, () => {
  logger.info(`57 Commercial Laundry demo API ready on http://localhost:${config.PORT}/api/v1 (${Date.now() - started} ms)`);
  logger.info(`Demo logins: owner@labahub.test · ramon@labahub.test · maria.santos@labahub.test — password ${DEMO_PASSWORD}`);
});
