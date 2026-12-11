// Real concurrency needs real PostgreSQL connections (PGlite is single-connection), so this suite
// runs only when TEST_DATABASE_URL points at a disposable database, e.g. local Supabase:
//   supabase start && supabase db reset
//   $env:TEST_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"; npm test -w @labahub/api
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgDb, type Db } from '../../src/db/db';

const url = process.env.TEST_DATABASE_URL;
const RAMON = 'a0000000-0000-4000-8000-000000000002';
const LIZA = 'a0000000-0000-4000-8000-000000000003';
const WDF = 'b0000000-0000-4000-8000-000000000001';

describe.skipIf(!url)('IT-C01 concurrency on real PostgreSQL', () => {
  let a: Db;
  let b: Db;
  beforeAll(() => { a = createPgDb(url!); b = createPgDb(url!); });
  afterAll(async () => { await a.close(); await b.close(); });

  const walkIn = async (name: string): Promise<string> => {
    const { rows } = await a.query<{ o: { id: string } }>(
      `select public.create_order($1, $2::jsonb) as o`,
      [RAMON, JSON.stringify({ fulfillment: 'Walk-in', customer_name: name, items: [{ service_id: WDF, qty: 6 }] })],
    );
    return rows[0]!.o.id;
  };
  const advance = (db: Db, actor: string, id: string, next: string) =>
    db.query('select public.advance_order_status($1, $2, $3::public.order_status)', [actor, id, next]);

  it('two staff racing for the last free washer: exactly one wins, no double allocation', async () => {
    await a.query(`update public.machines set status = 'Maintenance' where code in ('W3', 'W4') and status = 'Available'`);
    const [o1, o2] = [await walkIn('Race One'), await walkIn('Race Two')];
    const free = await a.query<{ n: number }>(`select count(*)::int as n from public.machines where type = 'Washer' and status = 'Available'`);
    expect(free.rows[0]!.n).toBe(1);

    const results = await Promise.allSettled([advance(a, RAMON, o1, 'Washing'), advance(b, LIZA, o2, 'Washing')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String(failed.reason.message)).toBe('NO_WASHER_AVAILABLE');
    const busy = await a.query<{ n: number }>(
      'select count(*)::int as n from public.machines where current_order_id = any ($1::uuid[])', [[o1, o2]]);
    expect(busy.rows[0]!.n).toBe(1);
  });

  it('two simultaneous completions credit loyalty points once', async () => {
    const { rows } = await a.query<{ id: string }>(
      `select id from public.orders where status = 'Ready for Pickup' and customer_id is not null order by claim_code limit 1`);
    const id = rows[0]!.id;
    await a.query(`select public.record_payment($1, $2, 'Cash', (select total_amount - amount_paid from public.orders where id = $2))`, [RAMON, id]);
    const results = await Promise.allSettled([advance(a, RAMON, id, 'Completed'), advance(b, LIZA, id, 'Completed')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const earned = await a.query<{ n: number }>(
      `select count(*)::int as n from public.loyalty_ledger where order_id = $1 and kind = 'earn'`, [id]);
    expect(earned.rows[0]!.n).toBe(1);
  });
});
