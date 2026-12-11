#!/usr/bin/env node
// 57 Commercial Laundry order walkthrough: plays the Customer, Staff and Admin through one complete
// Pickup & Delivery order against the running API, pausing after every step so you can
// watch the change on a phone or in the browser (signed in as Maria Santos, Customer).
//
//   node backend/scripts/walkthrough.mjs                  press Enter between steps
//   node backend/scripts/walkthrough.mjs --auto 8         8 seconds between steps
//   node backend/scripts/walkthrough.mjs --api http://192.168.1.20:4000/api/v1
//
// Uses the seeded demo accounts, so run it against the offline demo server (npm run dev:demo).
// No dependencies: plain fetch.
import { randomUUID } from 'node:crypto';
import readline from 'node:readline/promises';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const API = String(opt('api', process.env.LABAHUB_API_URL || 'http://localhost:4000/api/v1')).replace(/\/+$/, '');
const AUTO = opt('auto', null);
const DEMO_PASSWORD = 'LabaHub#2026'; // seeded demo accounts only (supabase/seed.sql)

const c = { dim: '\x1b[2m', bold: '\x1b[1m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', red: '\x1b[31m', reset: '\x1b[0m' };
const peso = (n) => `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const say = (s = '') => console.log(s);
const ok = (s) => say(`  ${c.green}✔${c.reset} ${s}`);
const blocked = (s) => say(`  ${c.yellow}⛔${c.reset} ${s}`);
const info = (s) => say(`  ${c.dim}${s}${c.reset}`);
const phone = (s) => say(`  ${c.cyan}📱 On the phone:${c.reset} ${s}`);
let stepNo = 0;
const step = (who, title) => {
  stepNo += 1;
  say('');
  say(`${c.bold}Step ${stepNo} · ${who}: ${title}${c.reset}`);
};

// With --auto, the first pause still waits for Enter (when run in a terminal) so there is time
// to sign in on the phone; after that the steps run by themselves.
const rl = AUTO === null || process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
async function pause(first = false) {
  if (AUTO === null) await rl.question(`${c.dim}  Press Enter for the next step (Ctrl+C to stop)…${c.reset}`);
  else if (first && rl) await rl.question(`${c.dim}  Press Enter to start; then a new step runs every ${AUTO} seconds…${c.reset}`);
  else await new Promise((r) => setTimeout(r, Number(AUTO) * 1000));
}

class ApiError extends Error {}
async function call(token, method, path, body) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['Idempotency-Key'] = randomUUID();
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new ApiError(json?.error?.message ?? `HTTP ${res.status}`);
    e.code = json?.error?.code ?? `HTTP_${res.status}`;
    throw e;
  }
  return json?.data;
}
const get = (t, p) => call(t, 'GET', p);
const post = (t, p, b = {}) => call(t, 'POST', p, b);

/** Runs an action the system must refuse; anything else stops the walkthrough. */
async function mustBeBlocked(expectedCode, action) {
  try {
    await action();
  } catch (e) {
    if (e instanceof ApiError && e.code === expectedCode) {
      blocked(`Refused as expected (${e.code}): ${e.message}`);
      return;
    }
    throw e;
  }
  throw new Error(`Expected ${expectedCode}, but the system allowed it`);
}

async function login(email) {
  const data = await post(null, '/auth/demo-login', { email, password: DEMO_PASSWORD });
  return data.access_token;
}

function showBill(o) {
  const title = o.bill_is_final ? 'Confirmed Final Bill' : 'Estimated Bill';
  info(`${title}:`);
  const items = [...(o.items ?? [])].sort((a, b) => (a.unit === 'order') - (b.unit === 'order'));
  for (const i of items) {
    const qty = i.unit === 'order' ? '' : ` ${Number(i.billable_qty)} ${i.unit}`;
    info(`  ${i.service_name}${qty} × ${peso(i.unit_price)} = ${peso(i.line_total)}`);
  }
  if (Number(o.promo_discount) > 0) info(`  Promo ${o.promo_code}: −${peso(o.promo_discount)}`);
  if (Number(o.points_discount) > 0) info(`  ${o.points_redeemed} points: −${peso(o.points_discount)}`);
  info(`  Delivery fee: ${peso(o.delivery_fee)}`);
  info(`  Total: ${peso(o.total_amount)}   (paid ${peso(o.amount_paid)}, ${o.payment_status})`);
}

function showTransition(t) {
  if (!t) return;
  if (t.machine) ok(`Machine assigned automatically: ${t.machine}`);
  if (t.freed_machine) ok(`Machine freed: ${t.freed_machine}`);
  if (t.loads) info(`Loads: ${t.loads} (about 7 kg per load)`);
  for (const d of t.supply_deductions ?? []) {
    const short = Number(d.shortfall) > 0 ? `, short by ${d.shortfall}` : '';
    info(`Supply used: ${d.supply ?? d.name} −${Number(d.used ?? d.qty)} ${d.unit} → ${Number(d.stock_after)} ${d.unit} left${short}`);
  }
  for (const l of t.low_stock ?? []) {
    say(`  ${c.yellow}⚠ Low stock:${c.reset} ${l.supply ?? l.name} ${Number(l.stock)} ${l.unit} (reorder at ${Number(l.reorder_level)})`);
  }
  if (t.points_awarded) ok(`Loyalty points earned: ${t.points_awarded}`);
}

async function move(staff, order, next) {
  const updated = await post(staff, `/orders/${order.id}/status`, { next_status: next, expected_status: order.status });
  ok(`${order.claim_code}: ${order.status} → ${updated.status}`);
  showTransition(updated.transition);
  return updated;
}

function manilaDate(daysAhead) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(Date.now() + daysAhead * 86_400_000));
}

async function main() {
  say(`${c.bold}57 Commercial Laundry order walkthrough${c.reset}  ${c.dim}(${API})${c.reset}`);
  await get(null, '/health');
  const [maria, ramon, teresa] = await Promise.all([
    login('maria.santos@labahub.test'), login('ramon@labahub.test'), login('owner@labahub.test'),
  ]);
  const [services, settings, me] = await Promise.all([get(null, '/services'), get(null, '/settings'), get(maria, '/me')]);
  const wdf = services.find((s) => s.name === 'Wash-Dry-Fold');
  const conditioner = services.find((s) => s.name === 'Extra fabric conditioner');
  const address = me.addresses.find((a) => a.is_default) ?? me.addresses[0];
  const pointsBefore = me.points_balance;

  say('Customer: Maria Santos · Staff: Ramon Bautista · Admin: Teresa Robles');
  phone('sign in as Maria Santos (Customer) and stay on the Track tab.');
  phone('the app refreshes by itself; pull down on a list if a change has not appeared yet.');
  await pause(true);

  // 1 ── Customer books ───────────────────────────────────────────────────────
  step('Customer (Maria)', 'books a Pickup & Delivery order');
  const request = {
    fulfillment: 'Pickup & Delivery',
    items: [{ service_id: wdf.id, qty: 6 }, { service_id: conditioner.id }],
    address_id: address.id,
    schedule_date: manilaDate(1),
    time_slot: settings.time_slots[1] ?? settings.time_slots[0],
    promo_code: 'SUKI10',
    points_to_redeem: pointsBefore >= 100 ? 100 : 0,
    payment_method: 'GCash',
    notes: 'Walkthrough order: please separate the whites',
  };
  info(`About 6 kg Wash-Dry-Fold + extra fabric conditioner, promo SUKI10, ${request.points_to_redeem} of ${pointsBefore} points`);
  info(`Pickup ${request.schedule_date}, ${request.time_slot} at ${address.house_street}, ${address.barangay}`);
  let order = await post(maria, '/orders', request);
  ok(`Booked: claim code ${c.bold}${order.claim_code}${c.reset}, status ${order.status}`);
  showBill(order);
  phone(`a new card ${order.claim_code} · Booked with an "Estimated Bill" of ${peso(order.total_amount)}. Tap it to see the QR claim code and the status timeline.`);
  await pause();

  // 2 ── Staff weighs ─────────────────────────────────────────────────────────
  step('Staff (Ramon)', 'picks up the laundry and weighs it: 7.4 kg');
  const kgItem = order.items.find((i) => i.unit === 'kg');
  const estimate = order.total_amount;
  order = await post(ramon, `/orders/${order.id}/weigh`, { items: [{ item_id: kgItem.id, actual_qty: 7.4 }] });
  ok(`Weighed: the bill is now final and the order is ${order.status}`);
  info(`Estimate ${peso(estimate)} → final ${peso(order.total_amount)} (weight changed from 6 kg to 7.4 kg)`);
  showBill(order);
  phone(`${order.claim_code} now shows "Confirmed Final Bill" ${peso(order.total_amount)} and the timeline is at Received. The bell icon has a new notification.`);
  await pause();

  // 3–6 ── Through the machines ───────────────────────────────────────────────
  step('Staff (Ramon)', 'starts washing');
  order = await move(ramon, order, 'Washing');
  phone(`the timeline moves to Washing and shows the washer (${order.transition?.machine ?? 'assigned'}).`);
  await pause();

  step('Staff (Ramon)', 'moves it to the dryer');
  order = await move(ramon, order, 'Drying');
  phone('the timeline moves to Drying.');
  await pause();

  step('Staff (Ramon)', 'folds the laundry');
  order = await move(ramon, order, 'Folding');
  phone('the timeline moves to Folding.');
  await pause();

  step('Staff (Ramon)', 'sends it out for delivery');
  order = await move(ramon, order, 'Out for Delivery');
  phone('the timeline shows Out for Delivery.');
  await pause();

  // 7 ── Unpaid completion guard ──────────────────────────────────────────────
  step('Staff (Ramon)', 'tries to mark it Completed before it is paid');
  await mustBeBlocked('UNPAID_BALANCE', () =>
    post(ramon, `/orders/${order.id}/status`, { next_status: 'Completed', expected_status: order.status }));
  phone('nothing changes: the order is still Out for Delivery and Unpaid.');
  await pause();

  // 8 ── Customer pays by GCash ───────────────────────────────────────────────
  step('Customer (Maria)', `pays ${peso(order.balance)} by GCash`);
  const reference = `10${String(Date.now()).slice(-11)}`;
  const payment = { method: 'GCash', amount: Number(order.balance), wallet_number: me.mobile, reference_no: reference };
  info(`GCash number ${me.mobile}, reference no. ${reference}`);
  await post(maria, `/orders/${order.id}/payments`, payment);
  ok('Payment submitted. It waits for staff to check it against the shop\'s GCash history.');
  info('Maria taps Pay again by accident:');
  await mustBeBlocked('OVERPAYMENT', () => post(maria, `/orders/${order.id}/payments`, payment));
  const other = (await get(maria, '/orders')).find((o) => o.id !== order.id && Number(o.balance) > 0 && !['Completed', 'Cancelled'].includes(o.status));
  if (other) {
    info(`Maria tries to reuse the same reference no. for another order (${other.claim_code}):`);
    await mustBeBlocked('DUPLICATE_REFERENCE', () =>
      post(maria, `/orders/${other.id}/payments`, { ...payment, amount: Number(other.balance) }));
  }
  phone(`open ${order.claim_code}: the GCash payment shows "Pending" verification.`);
  await pause();

  // 9–10 ── Staff verifies ────────────────────────────────────────────────────
  step('Staff (Ramon)', 'tries to complete it while the payment is still unchecked');
  await mustBeBlocked('PAYMENT_PENDING_REVIEW', () =>
    post(ramon, `/orders/${order.id}/status`, { next_status: 'Completed', expected_status: order.status }));
  await pause();

  step('Staff (Ramon)', 'checks GCash and verifies the payment');
  const detail = await get(ramon, `/orders/${order.id}`);
  const pending = detail.payments.find((p) => p.state === 'Pending');
  await post(ramon, `/payments/${pending.id}/review`, { approve: true, note: 'Found in GCash history' });
  order = await get(ramon, `/orders/${order.id}`);
  ok(`Verified. ${order.claim_code} is now ${order.payment_status} (${peso(order.amount_paid)} of ${peso(order.total_amount)})`);
  phone(`${order.claim_code} shows Paid.`);
  await pause();

  // 11 ── Completed + points ──────────────────────────────────────────────────
  step('Staff (Ramon)', 'delivers the laundry and marks it Completed');
  order = await move(ramon, order, 'Completed');
  const points = await get(maria, '/me/points');
  info(`Maria's points: ${pointsBefore} − ${request.points_to_redeem} redeemed + ${order.transition?.points_awarded ?? 0} earned = ${points.balance}`);
  phone('the order is Completed, and the Points tab shows the new balance and history.');
  await pause();

  // 12 ── Feedback ────────────────────────────────────────────────────────────
  step('Customer (Maria)', 'rates the service');
  await post(maria, `/orders/${order.id}/feedback`, { rating: 5, comment: 'Mabango at maayos ang tupi. Salamat!' });
  ok('5-star feedback saved (only once per completed order).');
  await mustBeBlocked('FEEDBACK_EXISTS', () => post(maria, `/orders/${order.id}/feedback`, { rating: 4 }));
  await pause();

  // 13 ── Admin view ──────────────────────────────────────────────────────────
  step('Admin (Teresa)', 'checks the dashboard and the audit trail');
  const dash = await get(teresa, '/admin/dashboard?days=7');
  info(`Sales today ${peso(dash.sales_today)} · in process ${dash.orders_in_process} · pending payments ${dash.pending_payments} · low stock ${dash.low_stock_count} · rating ${dash.average_rating ?? '–'} (${dash.rating_count})`);
  const logs = await get(teresa, `/admin/activity-logs?q=${encodeURIComponent(order.claim_code)}&limit=50`);
  say(`  Activity log for ${order.claim_code} (every change is recorded and cannot be edited):`);
  for (const l of [...logs].reverse()) {
    const time = new Date(l.created_at).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
    info(`  ${time}  ${l.summary}`);
  }
  phone('sign out and sign in as Teresa Robles (Admin) to see the same numbers on the Dashboard and the entries under Manage → Activity log.');

  say('');
  say(`${c.green}${c.bold}Done.${c.reset} ${order.claim_code} went from booking to completed, and the system refused every rule-breaking step.`);
  say(`${c.dim}Try it yourself on the phone next: book as a customer, then sign in as Ramon (Staff) to weigh and move it.${c.reset}`);
}

main()
  .catch((e) => {
    say('');
    say(`${c.red}✖ Walkthrough stopped: ${e.code ? `${e.code}: ` : ''}${e.message}${c.reset}`);
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
