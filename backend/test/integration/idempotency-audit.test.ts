// Retry safety (Idempotency-Key) and the audit trail.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, SVC, type TestContext } from '../helpers';

let t: TestContext;
beforeAll(async () => { t = await createTestContext(); });
afterAll(async () => { await t.close(); });

const countOrders = async (customerName: string) => {
  const { rows } = await t.db.query<{ n: number }>('select count(*)::int as n from public.orders where customer_name = $1', [customerName]);
  return rows[0]!.n;
};

describe('IT-I01 idempotent writes (flaky mobile data, double taps)', () => {
  const body = { fulfillment: 'Walk-in', customer_name: 'Pedro Penduko', items: [{ service_id: SVC.wdf, qty: 6 }] };

  it('replays the first response for a retried request instead of creating a second order', async () => {
    const headers = { 'Idempotency-Key': 'counter-tablet-0001' };
    const first = await t.as('ramon').post('/orders', body, headers);
    const retry = await t.as('ramon').post('/orders', body, headers);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.data.claim_code).toBe(first.body.data.claim_code);
    expect(await countOrders('Pedro Penduko')).toBe(1);
  });

  it('refuses to reuse a key for a different request', async () => {
    const res = await t.as('ramon').post('/orders', { ...body, customer_name: 'Someone Else' }, { 'Idempotency-Key': 'counter-tablet-0001' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('never records a payment twice when the request is retried', async () => {
    const o = await t.order('LND-0157');
    const headers = { 'Idempotency-Key': 'pay-LND-0157-cash-1' };
    await t.as('ramon').post(`/orders/${o.id}/payments`, { method: 'Cash', amount: 100 }, headers);
    const again = await t.as('ramon').post(`/orders/${o.id}/payments`, { method: 'Cash', amount: 100 }, headers);
    expect(again.body.data.amount_paid).toBe(100);
    const { rows } = await t.db.query<{ n: number }>('select count(*)::int as n from public.payments where order_id = $1', [o.id]);
    expect(rows[0]!.n).toBe(1);
  });

  it('lets a client retry with the same key after a business error (nothing was committed)', async () => {
    const o = await t.order('LND-0155');
    const headers = { 'Idempotency-Key': 'complete-LND-0155-a' };
    const fail = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Completed' }, headers);
    expect(fail.body.error.code).toBe('UNPAID_BALANCE');
    await t.as('ramon').post(`/orders/${o.id}/payments`, { method: 'Cash', amount: 320 });
    const ok = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Completed' }, headers);
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('Completed');
  });
});

describe('IT-A01 audit trail (who changed what, with role and time)', () => {
  it('logs order, payment, price, stock and machine changes with actor and role', async () => {
    await t.as('admin').patch(`/services/${SVC.wdf}`, { price: 36 });
    const supplies = (await t.as('liza').get('/supplies')).body.data;
    await t.as('liza').post(`/supplies/${supplies[0].id}/restock`, { qty: 5, note: 'Delivery from supplier' });
    const w2 = await t.machineId('W2');
    await t.as('admin').patch(`/machines/${w2}/status`, { status: 'Maintenance', note: 'Belt check' });
    await t.as('admin').patch(`/machines/${w2}/status`, { status: 'Available' });
    expect((await t.as('mark').patch('/me', { mobile: '0906 000 1111' })).status).toBe(200);
    expect((await t.as('mark').patch('/me', { mobile: '09060001111' })).status).toBe(200); // no change → no entry

    const logs = (await t.as('admin').get('/admin/activity-logs?limit=200')).body.data as {
      action: string; actor_name: string; actor_role: string; summary: string; details: Record<string, unknown>; created_at: string;
    }[];
    const find = (action: string) => logs.find((l) => l.action === action);

    expect(find('price.changed')).toMatchObject({ actor_name: 'Teresa Robles', actor_role: 'Admin' });
    expect(find('price.changed')!.summary).toContain('₱35.00/kg min 5 kg → ₱36.00/kg min 5 kg');
    expect(find('supply.restocked')).toMatchObject({ actor_name: 'Liza Mendoza', actor_role: 'Staff' });
    // quantities read like people write them: "5.4 → 10.4 L", not "5.400 → 10.400 L"
    expect(find('supply.restocked')!.summary).toMatch(/: \d+(\.\d*[1-9])? → \d+(\.\d*[1-9])? [a-zA-Z]+$/);
    expect(find('machine.status_changed')).toMatchObject({ actor_role: 'Admin' });
    expect(find('payment.recorded')).toMatchObject({ actor_name: 'Ramon Bautista', actor_role: 'Staff' });
    expect(find('order.status_changed')!.details).toMatchObject({ from: 'Ready for Pickup', to: 'Completed' });
    expect(find('order.created')).toBeTruthy();
    expect(find('profile.updated')).toMatchObject({ actor_name: 'Mark Villanueva', actor_role: 'Customer' });
    expect(find('profile.updated')!.details).toMatchObject({ before: { mobile: '09067773321' }, after: { mobile: '09060001111' } });
    expect(logs.filter((l) => l.action === 'profile.updated')).toHaveLength(1);
    expect(logs.every((l) => !Number.isNaN(Date.parse(l.created_at)))).toBe(true);
  });

  it('filters by action prefix and paginates newest first', async () => {
    const page = (await t.as('admin').get('/admin/activity-logs?action=payment.&limit=3')).body;
    expect(page.data).toHaveLength(3);
    expect(page.data.every((l: { action: string }) => l.action.startsWith('payment.'))).toBe(true);
    const next = (await t.as('admin').get(`/admin/activity-logs?action=payment.&limit=3&cursor=${page.next_cursor}`)).body;
    expect(next.data[0].id).toBeLessThan(page.data[2].id);
  });

  it('cannot be edited or deleted', async () => {
    await expect(t.db.query(`update public.activity_logs set summary = 'nothing happened'`)).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
    await expect(t.db.query('delete from public.activity_logs')).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
  });
});

describe('IT-D01 admin dashboard', () => {
  it('summarises sales, unpaid balances, workload, stock and ratings', async () => {
    const d = (await t.as('admin').get('/admin/dashboard?days=7')).body.data;
    const { rows } = await t.db.query<{ n: number }>('select count(*)::int as n from public.supplies where is_active and stock <= reorder_level');
    expect(d.sales_by_day).toHaveLength(7);
    expect(d.low_stock_count).toBe(rows[0]!.n);
    expect(d.low_stock).toHaveLength(rows[0]!.n);
    expect(d.rating_count).toBe(10);
    expect(d.average_rating).toBe(4.4);
    expect(d.payments_by_method.map((p: { method: string }) => p.method).sort()).toEqual(['Cash', 'GCash', 'Maya']);
    expect(d.unpaid_total).toBeGreaterThan(0);
  });
});
