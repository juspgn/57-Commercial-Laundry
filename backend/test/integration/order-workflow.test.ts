// End-to-end order lifecycle through the HTTP API (Booked/Received → … → Completed).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, IDS, SVC, type TestContext } from '../helpers';

let t: TestContext;
beforeAll(async () => { t = await createTestContext(); });
afterAll(async () => { await t.close(); });

const supplyStock = async (name: string) => {
  const { rows } = await t.db.query<{ stock: number }>('select stock::float8 as stock from public.supplies where name = $1', [name]);
  return rows[0]!.stock;
};

describe('IT-W01 counter walk-in: weigh → wash → dry → fold → ready → pay → complete → rate', () => {
  let id = '';

  it('creates a walk-in at the counter with a final bill (Figure 3: ₱282.50) linked to the customer by mobile', async () => {
    const res = await t.as('ramon').post('/orders', {
      fulfillment: 'Walk-in', customer_mobile: '0917 123 4567',
      items: [{ service_id: SVC.wdf, qty: 7.5 }, { service_id: SVC.fcon }],
    });
    expect(res.status).toBe(201);
    const o = res.body.data;
    id = o.id;
    expect(o).toMatchObject({
      claim_code: 'LND-0164', status: 'Received', bill_is_final: true, total_amount: 282.5,
      customer_id: IDS.maria, customer_name: 'Maria Santos', payment_status: 'Unpaid', channel: 'counter',
    });
    expect(o.items).toHaveLength(2);
    expect(o.next_statuses).toEqual(['Washing']);
  });

  it('assigns the first free washer and deducts supplies per 7 kg load inside the same transaction', async () => {
    const before = await supplyStock('Liquid detergent');
    const res = await t.as('ramon').post(`/orders/${id}/status`, { next_status: 'Washing', expected_status: 'Received' });
    expect(res.status).toBe(200);
    const tr = res.body.data.transition;
    expect(tr.machine).toBe('W2');                 // W1 is busy with LND-0161, W3 is in maintenance
    expect(tr.loads).toBe(2);                      // 7.5 kg → 2 loads
    expect(tr.supply_deductions).toEqual(expect.arrayContaining([
      expect.objectContaining({ supply: 'Liquid detergent', used: 0.2 }),
      expect.objectContaining({ supply: 'Fabric conditioner', used: 0.16 }),
      expect.objectContaining({ supply: 'Plastic bags (large)', used: 2 }),
    ]));
    expect(tr.supply_deductions.find((d: { supply: string }) => d.supply === 'Hangers')).toBeUndefined(); // 0 per load
    expect(tr.low_stock.map((l: { supply: string }) => l.supply)).toContain('Fabric conditioner');
    expect(await supplyStock('Liquid detergent')).toBeCloseTo(before - 0.2, 3);
    expect(res.body.data.machine.code).toBe('W2');
  });

  it('frees the washer and assigns a dryer, then frees the dryer at Folding', async () => {
    const dry = await t.as('ramon').post(`/orders/${id}/status`, { next_status: 'Drying' });
    expect(dry.body.data.transition).toMatchObject({ freed_machine: 'W2', machine: 'D2' });
    const fold = await t.as('ramon').post(`/orders/${id}/status`, { next_status: 'Folding' });
    expect(fold.body.data.transition).toMatchObject({ freed_machine: 'D2' });
    expect(fold.body.data.machine).toBeNull();
    const machines = (await t.as('ramon').get('/machines')).body.data;
    expect(machines.find((m: { code: string }) => m.code === 'W2').status).toBe('Available');
    expect(machines.find((m: { code: string }) => m.code === 'D2').status).toBe('Available');
  });

  it('releases a walk-in to Ready for Pickup and blocks completion while unpaid', async () => {
    const ready = await t.as('ramon').post(`/orders/${id}/status`, { next_status: 'Ready for Pickup' });
    expect(ready.status).toBe(200);
    const blocked = await t.as('ramon').post(`/orders/${id}/status`, { next_status: 'Completed' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('UNPAID_BALANCE');
    expect(blocked.body.error.message).toContain('₱282.50');
  });

  it('records the cash payment, completes the order and credits loyalty points exactly once', async () => {
    const pay = await t.as('ramon').post(`/orders/${id}/payments`, { method: 'Cash', amount: 282.5 });
    expect(pay.status).toBe(201);
    expect(pay.body.data).toMatchObject({ payment_status: 'Paid', balance: 0 });

    const done = await t.as('ramon').post(`/orders/${id}/status`, { next_status: 'Completed' });
    expect(done.status).toBe(200);
    expect(done.body.data.transition.points_awarded).toBe(5); // floor(282.50 / 50)
    const { rows } = await t.db.query<{ n: number }>(
      `select count(*)::int as n from public.loyalty_ledger where order_id = $1 and kind = 'earn'`, [id]);
    expect(rows[0]!.n).toBe(1);
  });

  it('notifies the customer at each step and lets them rate once', async () => {
    const inbox = (await t.as('maria').get('/me/notifications')).body.data;
    const titles = inbox.items.map((n: { title: string }) => n.title);
    expect(titles).toEqual(expect.arrayContaining(['Laundry received', 'Washing started', 'Ready for pickup!', 'Payment received', 'Order completed']));
    const rate = await t.as('maria').post(`/orders/${id}/feedback`, { rating: 5, comment: 'Mabango!' });
    expect(rate.status).toBe(201);
    expect(rate.body.data.handled_by).toBe(IDS.ramon);
    const again = await t.as('maria').post(`/orders/${id}/feedback`, { rating: 4 });
    expect(again.body.error.code).toBe('FEEDBACK_EXISTS');
  });
});

describe('IT-W02 app booking: estimate → shop weighing recalculates the final bill → e-wallet verification', () => {
  let id = '';

  it('shows the customer an estimated bill until the laundry is weighed (Figure 1: ₱302.00)', async () => {
    const o = (await t.as('juan').get('/orders/by-code/LND-0163')).body.data;
    id = o.id;
    expect(o).toMatchObject({ status: 'Booked', bill_is_final: false, total_amount: 302, estimated_total: 302, promo_code: 'SUKI10' });
    expect(o.payments[0]).toMatchObject({ method: 'GCash', state: 'Pending', amount: 302 });
  });

  it('recomputes the bill from the actual weight, keeping the SUKI10 discount and the ₱50 fee', async () => {
    const item = (await t.order('LND-0163')).items[0];
    const res = await t.as('liza').post(`/orders/${id}/weigh`, { items: [{ item_id: item.id, actual_qty: 9.4 }] });
    expect(res.status).toBe(200);
    // 9.4 kg × ₱35 = ₱329.00 − 10% (₱32.90) + ₱50 fee = ₱346.10
    expect(res.body.data).toMatchObject({
      status: 'Received', bill_is_final: true, items_subtotal: 329, promo_discount: 32.9, delivery_fee: 50,
      total_amount: 346.1, estimated_total: 302,
    });
  });

  it('counts the GCash payment only after staff verify the reference number', async () => {
    const pending = (await t.as('liza').get('/payments/pending')).body.data;
    const gcash = pending.find((p: { reference_no: string }) => p.reference_no === '1012345678901');
    expect(gcash).toBeTruthy();
    const ok = await t.as('liza').post(`/payments/${gcash.id}/review`, { approve: true });
    expect(ok.body.data).toMatchObject({ amount_paid: 302, balance: 44.1, payment_status: 'Partial' });
  });

  it('collects the weight-adjustment difference and refuses overpayment', async () => {
    const rest = await t.as('liza').post(`/orders/${id}/payments`, { method: 'Cash', amount: 44.1 });
    expect(rest.body.data).toMatchObject({ payment_status: 'Paid', balance: 0 });
    const extra = await t.as('liza').post(`/orders/${id}/payments`, { method: 'Cash', amount: 1 });
    expect(extra.status).toBe(422);
    expect(extra.body.error.code).toBe('OVERPAYMENT');
  });
});

describe('IT-W03 lighter-than-estimated laundry: prepaid customer gets a refund', () => {
  it('shows the refund due after weighing and records the refund', async () => {
    const created = await t.as('ana').post('/orders', {
      fulfillment: 'Delivery Only', address: { house_street: '88 Sumulong Hwy.', barangay: 'Brgy. San Isidro', city: 'Antipolo City' },
      items: [{ service_id: SVC.wdf, qty: 8 }], payment_method: 'Maya',
      payment: { method: 'Maya', wallet_number: '09952228810', reference_no: '6612345678', amount: 310 },
    });
    expect(created.status).toBe(201);
    const o = created.body.data;
    expect(o.total_amount).toBe(310); // 8 kg × 35 + ₱30 delivery-only fee
    await t.as('liza').post(`/payments/${o.payments[0].id}/review`, { approve: true });

    const weighed = await t.as('liza').post(`/orders/${o.id}/weigh`, { items: [{ item_id: o.items[0].id, actual_qty: 6 }] });
    expect(weighed.body.data).toMatchObject({ total_amount: 240, amount_paid: 310, refund_due: 70, payment_status: 'Paid' });

    const tooMuch = await t.as('liza').post(`/orders/${o.id}/payments`, { method: 'Cash', amount: 71, kind: 'Refund' });
    expect(tooMuch.body.error.code).toBe('REFUND_EXCEEDS_CREDIT');
    const refund = await t.as('liza').post(`/orders/${o.id}/payments`, { method: 'Cash', amount: 70, kind: 'Refund' });
    expect(refund.body.data).toMatchObject({ amount_paid: 240, refund_due: 0, balance: 0 });
  });
});

describe('IT-W04 public claim-code tracking', () => {
  it('requires the last 4 digits of the mobile number and hides personal details', async () => {
    const { default: request } = await import('supertest');
    const ok = await request(t.app).get('/api/v1/track/lnd-163?last4=1234');
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ claim_code: 'LND-0163', area: 'Brgy. Poblacion, Antipolo City' });
    expect(JSON.stringify(ok.body)).not.toContain('Juan');
    expect(JSON.stringify(ok.body)).not.toContain('Mabini');
    const wrong = await request(t.app).get('/api/v1/track/LND-0163?last4=0000');
    expect(wrong.status).toBe(404);
  });
});
