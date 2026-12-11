// Edge cases for every strict business rule (section 5 of the brief).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, manilaWeekday, SVC, ADDRESS, type TestContext } from '../helpers';

let t: TestContext;
beforeAll(async () => { t = await createTestContext(); });
afterAll(async () => { await t.close(); });

const setMachine = (code: string, status: 'Available' | 'Maintenance') =>
  t.machineId(code).then((id) => t.as('admin').patch(`/machines/${id}/status`, { status }));

describe('IT-R01 unpaid completion lock', () => {
  it('rejects Completed while a balance is unpaid — in the API and in the database itself', async () => {
    const o = await t.order('LND-0157'); // Ready for Pickup, ₱170.00 unpaid
    const res = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Completed' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'UNPAID_BALANCE' });
    expect(res.body.error.message).toContain('₱170.00');
    // Even a direct UPDATE that bypasses the RPC is stopped by the CHECK constraint
    await expect(t.db.query(`update public.orders set status = 'Completed' where claim_code = 'LND-0157'`))
      .rejects.toThrow(/orders_completed_paid_chk/);
    expect((await t.order('LND-0157')).status).toBe('Ready for Pickup');
  });

  it('waits for a pending e-wallet payment to be verified, and says so (not "record the payment")', async () => {
    const o = await t.order('LND-0155'); // Ready, ₱320 unpaid, Ana
    await t.as('ana').post(`/orders/${o.id}/payments`, { method: 'GCash', amount: 320, wallet_number: '09952228810', reference_no: '3312345678' });
    const res = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Completed' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PAYMENT_PENDING_REVIEW'); // pending money does not count as paid
    expect(res.body.error.message).toContain('₱320.00 waiting for verification');
    expect((await t.order('LND-0155')).status).toBe(o.status);
  });
});

describe('IT-R02 machine availability lock', () => {
  it('blocks Washing when no washer is Available and leaves stock untouched', async () => {
    await setMachine('W2', 'Maintenance');
    await setMachine('W4', 'Maintenance'); // W1 is busy, W3 already in maintenance
    try {
      const o = await t.order('LND-0160'); // Received
      const res = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Washing' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('NO_WASHER_AVAILABLE');
      expect((await t.order('LND-0160')).status).toBe('Received');
      const { rows } = await t.db.query<{ n: number }>(
        'select count(*)::int as n from public.supply_transactions where order_id = $1', [o.id]);
      expect(rows[0]!.n).toBe(0); // the whole transaction rolled back
    } finally {
      await setMachine('W2', 'Available');
      await setMachine('W4', 'Available');
    }
  });

  it('blocks Drying when no dryer is Available and keeps the washer assigned', async () => {
    await setMachine('D2', 'Maintenance');
    await setMachine('D3', 'Maintenance'); // D1 is busy
    try {
      const o = await t.order('LND-0161'); // Washing on W1
      const res = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Drying' });
      expect(res.body.error.code).toBe('NO_DRYER_AVAILABLE');
      const after = await t.order('LND-0161');
      expect(after.status).toBe('Washing');
      expect(after.machine.code).toBe('W1');
    } finally {
      await setMachine('D2', 'Available');
      await setMachine('D3', 'Available');
    }
  });

  it('cannot put a running machine into maintenance', async () => {
    const res = await setMachine('W1', 'Maintenance');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MACHINE_IN_USE');
  });
});

describe('IT-R03 status pipeline integrity', () => {
  it('rejects skipped steps (API and direct SQL) and stale screens', async () => {
    const o = await t.order('LND-0160'); // Received
    const skip = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Folding' });
    expect(skip.body.error.code).toBe('INVALID_TRANSITION');
    await expect(t.db.query(`update public.orders set status = 'Folding' where claim_code = 'LND-0160'`))
      .rejects.toThrow(/INVALID_TRANSITION/);
    const stale = await t.as('ramon').post(`/orders/${o.id}/status`, { next_status: 'Washing', expected_status: 'Booked' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_STATUS');
  });

  it('only cancels Booked orders without verified payments, and returns redeemed points', async () => {
    const received = await t.order('LND-0160');
    expect((await t.as('ramon').post(`/orders/${received.id}/cancel`, {})).body.error.code).toBe('INVALID_TRANSITION');

    const before = (await t.as('maria').get('/me/points')).body.data.balance;
    const booked = await t.as('maria').post('/orders', {
      fulfillment: 'Pickup & Delivery', address: ADDRESS, schedule_date: todayManila(), time_slot: '1–3 PM',
      items: [{ service_id: SVC.wdf, qty: 6 }], points_to_redeem: 100,
    });
    expect(booked.status).toBe(201);
    expect(booked.body.data).toMatchObject({ points_discount: 50, total_amount: 210 }); // 210 − 50 + 50 fee
    expect((await t.as('maria').get('/me/points')).body.data.balance).toBe(before - 100);
    const cancel = await t.as('maria').post(`/orders/${booked.body.data.id}/cancel`, { reason: 'Change of plans' });
    expect(cancel.body.data.status).toBe('Cancelled');
    expect((await t.as('maria').get('/me/points')).body.data.balance).toBe(before);
  });
});

describe('IT-R04 duplicate rejection', () => {
  it('rejects a GCash reference number that was already used', async () => {
    const o = await t.order('LND-0159');
    const res = await t.as('ramon').post(`/orders/${o.id}/payments`, {
      method: 'GCash', amount: 100, wallet_number: '09285550198', reference_no: '5012345678001', // used by LND-0134
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_REFERENCE');
  });

  it('rejects duplicate promo codes, supply names and service names (case/space-insensitive)', async () => {
    const promo = await t.as('admin').post('/promos', { code: 'suki10', kind: 'percent', value: 5 });
    expect(promo.body.error.code).toBe('DUPLICATE_PROMO');
    const supply = await t.as('admin').post('/supplies', {
      name: '  liquid DETERGENT ', unit: 'L', stock: 5, reorder_level: 2, use_per_load: 0.1, cost_per_unit: 90,
    });
    expect(supply.body.error.code).toBe('DUPLICATE_SUPPLY');
    const service = await t.as('admin').post('/services', { name: 'wash-dry-fold', unit: 'kg', price: 40 });
    expect(service.body.error.code).toBe('DUPLICATE_SERVICE');
  });

  it('allows a removed promo code to be created again', async () => {
    const created = await t.as('admin').post('/promos', { code: 'PASKO15', kind: 'percent', value: 15, note: 'Christmas' });
    expect(created.status).toBe(201);
    await t.as('admin').delete(`/promos/${created.body.data.id}`);
    expect((await t.as('admin').post('/promos', { code: 'PASKO15', kind: 'percent', value: 15 })).status).toBe(201);
  });
});

describe('IT-R05 promo and points rules', () => {
  const quote = (who: string, extra: object) =>
    t.as(who).post('/orders/quote', { fulfillment: 'Walk-in', items: [{ service_id: SVC.wdf, qty: 8 }], ...extra });

  it('rejects unknown codes and first-order promos for returning customers', async () => {
    expect((await quote('maria', { promo_code: 'NOPE99' })).body.error.code).toBe('PROMO_INVALID');
    expect((await quote('maria', { promo_code: 'WELCOME50' })).body.error.code).toBe('PROMO_FIRST_ORDER_ONLY');
  });

  it('gives a new customer ₱50 off their first order', async () => {
    const id = await t.newCustomer('Liza Soberano', '09170000001');
    const res = await quote(id, { promo_code: 'welcome50' });
    expect(res.status).toBe(200);
    expect(res.body.data.bill).toMatchObject({ items_subtotal: 280, promo_discount: 50, total: 230 });
  });

  it('applies weekday promos only on their day (Asia/Manila)', async () => {
    const today = manilaWeekday();
    await t.as('admin').post('/promos', { code: 'TODAY5', kind: 'percent', value: 5, weekday: today });
    await t.as('admin').post('/promos', { code: 'TOMORROW5', kind: 'percent', value: 5, weekday: (today + 1) % 7 });
    expect((await quote('maria', { promo_code: 'TODAY5' })).body.data.bill.promo_discount).toBe(14);
    expect((await quote('maria', { promo_code: 'TOMORROW5' })).body.error.code).toBe('PROMO_WRONG_DAY');
  });

  it('redeems points only in blocks of 100, within the balance, and never beyond the bill', async () => {
    expect((await quote('maria', { points_to_redeem: 150 })).body.error.code).toBe('INVALID_POINTS');
    expect((await quote('mark', { points_to_redeem: 100 })).body.error.code).toBe('INSUFFICIENT_POINTS');
    const small = await t.as('maria').post('/orders', {
      fulfillment: 'Walk-in', items: [{ service_id: SVC.iron, qty: 1 }], points_to_redeem: 100,
    });
    expect(small.body.error.code).toBe('POINTS_EXCEED_BILL');
  });
});

describe('IT-R06 input validation', () => {
  it('requires street, barangay and city for pickup & delivery', async () => {
    const res = await t.as('maria').post('/orders', { fulfillment: 'Pickup & Delivery', items: [{ service_id: SVC.wdf, qty: 8 }] });
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toHaveProperty('address');
  });

  it('validates GCash/Maya numbers (11 digits, 09…) and reference numbers (8–13 digits)', async () => {
    const o = await t.order('LND-0159');
    const res = await t.as('ramon').post(`/orders/${o.id}/payments`, {
      method: 'Maya', amount: 100, wallet_number: '0928555', reference_no: '1234567',
    });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['reference_no', 'wallet_number']);
  });

  it('rejects unknown time slots and past dates in the database layer too', async () => {
    const res = await t.as('maria').post('/orders', {
      fulfillment: 'Pickup & Delivery', address: ADDRESS, schedule_date: '2020-01-01', time_slot: 'Midnight',
      items: [{ service_id: SVC.wdf, qty: 8 }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

function todayManila(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
}
