// RBAC on the API, RBAC inside the RPCs, and Row-Level Security for direct Supabase access.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, IDS, SVC, type TestContext } from '../helpers';

let t: TestContext;
beforeAll(async () => { t = await createTestContext(); });
afterAll(async () => { await t.close(); });

describe('IT-S01 authentication', () => {
  it('rejects missing, malformed and forged tokens', async () => {
    expect((await request(t.app).get('/api/v1/me')).status).toBe(401);
    expect((await request(t.app).get('/api/v1/me').set('Authorization', 'Bearer not-a-jwt')).status).toBe(401);
    const forged = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhMDAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDEifQ.x';
    expect((await request(t.app).get('/api/v1/me').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
  });

  it('takes the role from profiles, not from the token', async () => {
    const me = (await t.as('maria').get('/me')).body.data;
    expect(me).toMatchObject({ role: 'Customer', full_name: 'Maria Santos', points_balance: 106 });
  });
});

describe('IT-S02 role-based access on endpoints', () => {
  it.each([
    ['get', '/admin/dashboard'], ['get', '/machines'], ['get', '/supplies'], ['get', '/promos'],
    ['get', '/admin/activity-logs'], ['get', '/payments/pending'],
  ])('Customer cannot %s %s', async (method, url) => {
    const res = await t.as('maria')[method as 'get'](url);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('Staff can run the counter but cannot change prices, promos, supplies or machines', async () => {
    const supplies = (await t.as('ramon').get('/supplies')).body.data;
    expect((await t.as('ramon').post(`/supplies/${supplies[0].id}/restock`, { qty: 1 })).status).toBe(200);
    expect((await t.as('ramon').patch(`/services/${SVC.wdf}`, { price: 1 })).status).toBe(403);
    expect((await t.as('ramon').post('/promos', { code: 'FREE100', kind: 'percent', value: 100 })).status).toBe(403);
    expect((await t.as('ramon').delete(`/supplies/${supplies[0].id}`)).status).toBe(403);
    expect((await t.as('ramon').patch(`/machines/${await t.machineId('W2')}/status`, { status: 'Maintenance' })).status).toBe(403);
    expect((await t.as('ramon').get('/admin/dashboard')).status).toBe(403);
  });

  it("Customers only see their own orders; another customer's order looks like it does not exist", async () => {
    const mine = (await t.as('maria').get('/orders?limit=100')).body.data;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((o: { customer_id: string }) => o.customer_id === IDS.maria)).toBe(true);
    const josesOrder = await t.order('LND-0161');
    const res = await t.as('maria').get(`/orders/${josesOrder.id}`);
    expect(res.status).toBe(404);
  });

  it('a customer cannot move orders through the pipeline or weigh them', async () => {
    const own = await t.order('LND-0157'); // Maria's own order
    expect((await t.as('maria').post(`/orders/${own.id}/status`, { next_status: 'Completed' })).status).toBe(403);
    expect((await t.as('maria').post(`/orders/${own.id}/weigh`, { items: [] })).status).toBe(403);
  });
});

describe('IT-S03 RBAC inside the database RPCs (defense in depth)', () => {
  it('refuses a customer actor even if someone calls the function directly', async () => {
    const o = await t.order('LND-0157');
    await expect(t.db.query(`select public.advance_order_status($1, $2, 'Completed')`, [IDS.maria, o.id]))
      .rejects.toThrow(/FORBIDDEN/);
    await expect(t.db.query(`select public.set_machine_status($1, $2, 'Maintenance')`, [IDS.ramon, await t.machineId('W2')]))
      .rejects.toThrow(/FORBIDDEN/);
  });
});

describe('IT-S04 Row-Level Security for direct Supabase client access', () => {
  it('a customer reads only their own orders and nothing operational', async () => {
    const orders = await t.asDbRole<{ customer_id: string }>('authenticated', IDS.maria, 'select customer_id from public.orders');
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.every((o) => o.customer_id === IDS.maria)).toBe(true);
    for (const table of ['promo_codes', 'machines', 'supplies', 'activity_logs', 'supply_transactions']) {
      expect(await t.asDbRole('authenticated', IDS.maria, `select * from public.${table}`)).toHaveLength(0);
    }
  });

  it('a customer cannot write orders or call RPCs with the public key', async () => {
    await expect(t.asDbRole('authenticated', IDS.maria,
      `insert into public.orders (customer_name, channel, fulfillment) values ('Hacker', 'app', 'Walk-in')`))
      .rejects.toThrow(/permission denied/);
    await expect(t.asDbRole('authenticated', IDS.maria, `select public.create_order($1, '{}'::jsonb)`, [IDS.maria]))
      .rejects.toThrow(/permission denied/);
    await expect(t.asDbRole('authenticated', IDS.maria, `update public.profiles set role = 'Admin' where id = $1`, [IDS.maria]))
      .rejects.toThrow(/permission denied/);
  });

  it('a customer may only mark their own notifications as read (no other columns)', async () => {
    const own = await t.asDbRole('authenticated', IDS.maria,
      'update public.notifications set read_at = now() where read_at is null returning profile_id');
    expect(own.every((n) => (n as { profile_id: string }).profile_id === IDS.maria)).toBe(true);
    await expect(t.asDbRole('authenticated', IDS.maria, `update public.notifications set title = 'x'`))
      .rejects.toThrow(/permission denied/);
  });

  it('staff see every order but not the audit log; the admin sees the audit log', async () => {
    const staffOrders = await t.asDbRole('authenticated', IDS.ramon, 'select id from public.orders');
    const { rows } = await t.db.query<{ n: number }>('select count(*)::int as n from public.orders');
    expect(staffOrders).toHaveLength(rows[0]!.n);
    expect(await t.asDbRole('authenticated', IDS.ramon, 'select id from public.activity_logs')).toHaveLength(0);
    expect((await t.asDbRole('authenticated', IDS.admin, 'select id from public.activity_logs limit 5')).length).toBe(5);
  });

  it('anonymous visitors can read the price list but no orders', async () => {
    expect((await t.asDbRole('anon', null, 'select name from public.services')).length).toBe(8);
    await expect(t.asDbRole('anon', null, 'select * from public.orders')).rejects.toThrow(/permission denied/);
  });
});
