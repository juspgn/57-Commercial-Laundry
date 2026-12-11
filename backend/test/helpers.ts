// Integration-test harness: the real Express app + real JWT verification + a fresh in-process
// PostgreSQL (PGlite) loaded with the real migrations and seed. One database per test file.
import { pino } from 'pino';
import request from 'supertest';
import { createApp } from '../src/app';
import { createDemoAuth } from '../src/auth';
import { loadConfig } from '../src/config';
import type { Queryable } from '../src/db/db';
import { createPgliteDb } from '../src/db/pglite-db';

export const IDS = {
  admin: 'a0000000-0000-4000-8000-000000000001',
  ramon: 'a0000000-0000-4000-8000-000000000002',
  liza: 'a0000000-0000-4000-8000-000000000003',
  maria: 'a0000000-0000-4000-8000-000000000011',
  jose: 'a0000000-0000-4000-8000-000000000012',
  ana: 'a0000000-0000-4000-8000-000000000013',
  mark: 'a0000000-0000-4000-8000-000000000014',
  juan: 'a0000000-0000-4000-8000-000000000015',
} as const;
export type Who = keyof typeof IDS;

export const SVC = {
  wdf: 'b0000000-0000-4000-8000-000000000001',
  wdo: 'b0000000-0000-4000-8000-000000000002',
  iron: 'b0000000-0000-4000-8000-000000000003',
  comf: 'b0000000-0000-4000-8000-000000000004',
  dry: 'b0000000-0000-4000-8000-000000000005',
  shoe: 'b0000000-0000-4000-8000-000000000006',
  fcon: 'b0000000-0000-4000-8000-000000000007',
} as const;

export const ADDRESS = { house_street: '45 Mabini St.', barangay: 'Brgy. Poblacion', city: 'Antipolo City', landmark: 'near the chapel' };

export async function createTestContext() {
  const db = await createPgliteDb();
  const config = loadConfig({ NODE_ENV: 'test', AUTH_MODE: 'demo', LOG_LEVEL: 'silent', RATE_LIMIT_PER_MINUTE: '100000' });
  const auth = createDemoAuth(config.DEMO_JWT_SECRET);
  const app = createApp({ db, verifier: auth.verifier, config, logger: pino({ level: 'silent' }), demoAuth: auth });
  const tokens = new Map<string, string>();
  const tokenFor = async (id: string) => {
    if (!tokens.has(id)) tokens.set(id, await auth.sign(id));
    return tokens.get(id)!;
  };

  /** HTTP client acting as a seeded user (or any profile id). */
  const as = (who: Who | string) => {
    const id = who in IDS ? IDS[who as Who] : who;
    const authz = async () => `Bearer ${await tokenFor(id)}`;
    return {
      get: async (url: string) => request(app).get(`/api/v1${url}`).set('Authorization', await authz()),
      post: async (url: string, body: object = {}, headers: Record<string, string> = {}) =>
        request(app).post(`/api/v1${url}`).set('Authorization', await authz()).set(headers).send(body),
      patch: async (url: string, body: object = {}) =>
        request(app).patch(`/api/v1${url}`).set('Authorization', await authz()).send(body),
      delete: async (url: string) => request(app).delete(`/api/v1${url}`).set('Authorization', await authz()),
    };
  };

  /** Looks up a seeded order by claim code (as Admin). */
  const order = async (code: string) => {
    const res = await as('admin').get(`/orders/by-code/${code}`);
    if (res.status !== 200) throw new Error(`order ${code}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };

  const machineId = async (code: string): Promise<string> => {
    const { rows } = await db.query<{ id: string }>('select id from public.machines where code = $1', [code]);
    return rows[0]!.id;
  };

  /** Creates a brand-new customer account the way Supabase Auth would (trigger makes the profile). */
  const newCustomer = async (fullName: string, mobile: string): Promise<string> => {
    const { rows } = await db.query<{ id: string }>(
      `insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), $1, $2) returning id`,
      [`${mobile}@test.local`, JSON.stringify({ full_name: fullName, mobile })],
    );
    return rows[0]!.id;
  };

  /** Runs SQL as a Supabase client role with auth.uid() = sub (RLS applies). */
  const asDbRole = <T = Record<string, unknown>>(role: 'anon' | 'authenticated', sub: string | null, sql: string, params: unknown[] = []) =>
    db.transaction(async (tx: Queryable) => {
      await tx.query(`set local role ${role}`);
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [sub ?? '']);
      return (await tx.query<T>(sql, params)).rows;
    });

  return { db, app, as, order, machineId, newCustomer, asDbRole, close: () => db.close() };
}

export type TestContext = Awaited<ReturnType<typeof createTestContext>>;

/** Manila calendar weekday (0 = Sunday) — the same clock the promo rules use. */
export function manilaWeekday(date = new Date()): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', weekday: 'short' }).format(date);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}
