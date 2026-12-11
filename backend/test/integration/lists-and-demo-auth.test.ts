// Order-board list filters (found while previewing the mobile app) and the offline demo
// sign-up / sign-in endpoints that stand in for Supabase Auth during the defense.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDb } from '../../src/db/pglite-db';
import { createTestContext, IDS, type TestContext } from '../helpers';

let t: TestContext;
beforeAll(async () => { t = await createTestContext(); });
afterAll(async () => { await t.close(); });

describe('IT-L01 order board filters', () => {
  it('filters by several statuses at once, including names with spaces', async () => {
    const statuses = ['Booked', 'Ready for Pickup', 'Out for Delivery'];
    const res = await t.as('ramon').get(`/orders?status=${encodeURIComponent(statuses.join(','))}&sort=oldest&limit=50`);
    expect(res.status).toBe(200);
    const rows = res.body.data as { claim_code: string; status: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((o) => statuses.includes(o.status))).toBe(true);
    expect(rows.map((o) => o.claim_code)).toEqual(expect.arrayContaining(['LND-0155', 'LND-0159', 'LND-0163']));
  });

  it('searches by claim code, customer name and mobile number', async () => {
    const byCode = (await t.as('ramon').get('/orders?q=lnd-0161')).body.data;
    expect(byCode.map((o: { claim_code: string }) => o.claim_code)).toEqual(['LND-0161']);
    const byName = (await t.as('ramon').get('/orders?q=juan')).body.data;
    expect(byName.every((o: { customer_name: string }) => /juan/i.test(o.customer_name))).toBe(true);
    const byMobile = (await t.as('ramon').get('/orders?q=09175551234')).body.data;
    expect(byMobile.length).toBeGreaterThan(0);
  });

  it('rejects unknown status names', async () => {
    const res = await t.as('ramon').get('/orders?status=Lost');
    expect(res.status).toBe(422);
  });
});

describe('IT-M01 production bootstrap (migrations only, no demo seed)', () => {
  it('ships the price list, promos, machines and supply items but no accounts or orders', async () => {
    const db = await createPgliteDb({ seed: false });
    try {
      const count = async (sql: string) => Number((await db.query<{ n: number }>(sql)).rows[0]!.n);
      expect(await count('select count(*) as n from public.services where is_active')).toBe(8);
      expect(await count("select count(*) as n from public.promo_codes where code in ('SUKI10','WELCOME50','TUESDAY20')")).toBe(3);
      expect(await count("select count(*) as n from public.machines where type = 'Washer'")).toBe(4);
      expect(await count("select count(*) as n from public.machines where type = 'Dryer'")).toBe(3);
      expect(await count('select count(*) as n from public.supplies where stock = 0')).toBe(5);
      expect(await count('select count(*) as n from public.profiles')).toBe(0);
      expect(await count('select count(*) as n from public.orders')).toBe(0);
      const wdf = (await db.query<{ price: number; min_qty: number }>(
        "select price::float8 as price, min_qty::float8 as min_qty from public.services where name = 'Wash-Dry-Fold'")).rows[0];
      expect(wdf).toEqual({ price: 35, min_qty: 5 });
    } finally {
      await db.close();
    }
  });
});

describe('IT-D02 demo sign-up and sign-in (AUTH_MODE=demo only)', () => {
  const api = () => request(t.app);

  it('signs in seeded accounts only with the right password', async () => {
    const ok = await api().post('/api/v1/auth/demo-login').send({ email: 'maria.santos@labahub.test', password: 'LabaHub#2026' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.access_token).toBeTruthy();
    const bad = await api().post('/api/v1/auth/demo-login').send({ email: 'maria.santos@labahub.test', password: 'wrong-password' });
    expect(bad.status).toBe(401);
  });

  it('creates a Customer account even if the sign-up asks for another role', async () => {
    const res = await api().post('/api/v1/auth/demo-signup').send({
      full_name: 'Rosa Garcia', mobile: '0918 222 3344', email: 'rosa.garcia@example.test', password: 'Sampaguita#1', role: 'Admin',
    });
    expect(res.status).toBe(201);
    const me = await api().get('/api/v1/me').set('Authorization', `Bearer ${res.body.data.access_token}`);
    expect(me.body.data).toMatchObject({ full_name: 'Rosa Garcia', mobile: '09182223344', role: 'Customer', points_balance: 0 });

    const login = await api().post('/api/v1/auth/demo-login').send({ email: 'ROSA.GARCIA@example.test', password: 'Sampaguita#1' });
    expect(login.status).toBe(200);
  });

  it('rejects a duplicate email and invalid input with field messages', async () => {
    const dup = await api().post('/api/v1/auth/demo-signup').send({
      full_name: 'Maria Copy', mobile: '09170000001', email: 'maria.santos@labahub.test', password: 'LongEnough1',
    });
    expect(dup.status).toBe(422);
    expect(dup.body.error.fields.email).toBeTruthy();

    const invalid = await api().post('/api/v1/auth/demo-signup').send({ full_name: 'X', mobile: '0817', email: 'nope', password: 'short' });
    expect(invalid.status).toBe(422);
    expect(Object.keys(invalid.body.error.fields)).toEqual(expect.arrayContaining(['full_name', 'mobile', 'email', 'password']));
  });

  it('keeps the seeded profiles untouched', async () => {
    const me = (await t.as('maria').get('/me')).body.data;
    expect(me.id).toBe(IDS.maria);
  });
});
