// The live estimate in the app (TypeScript) and the authoritative bill in the database (PL/pgSQL)
// must never disagree by even a centavo. 500 random + edge vectors through both implementations.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeBill, computeLoads, type BillInput, type BillLineInput } from '@labahub/shared';
import { createPgliteDb } from '../../src/db/pglite-db';
import type { Db } from '../../src/db/db';

let db: Db;
beforeAll(async () => { db = await createPgliteDb({ seed: false }); });
afterAll(async () => { await db.close(); });

// Deterministic PRNG so failures are reproducible
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

function randomInput(r: () => number): BillInput {
  const lines: BillLineInput[] = Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({
    kind: 'service' as const,
    unitPrice: pick(r, [15, 30, 35, 35.5, 150, 180, 250, 12.75, 0.99]),
    minQty: pick(r, [0, 1, 5]),
    qty: Math.max(0.01, Math.round(r() * 3000) / 100),
  }));
  if (r() < 0.5) lines.push({ kind: 'addon', unitPrice: pick(r, [20, 30, 12.5]), minQty: 0, qty: 1 });
  const promoRoll = r();
  return {
    lines,
    deliveryFee: pick(r, [0, 30, 50]),
    promo: promoRoll < 0.4 ? null
      : promoRoll < 0.8 ? { kind: 'percent', value: pick(r, [5, 10, 12.5, 20, 33.33, 100]) }
        : { kind: 'fixed', value: pick(r, [10, 50, 500]) },
    points: pick(r, [0, 0, 100, 200, 300]),
  };
}

async function sqlBill(input: BillInput) {
  const lines = input.lines.map((l) => ({ kind: l.kind, unit_price: l.unitPrice, min_qty: l.minQty, qty: l.qty }));
  const { rows } = await db.query<{ b: Record<string, unknown> & { lines: { billable_qty: number; line_total: number }[] } }>(
    'select public.calc_bill($1::jsonb, $2, $3::public.promo_kind, $4, $5, 100, 50) as b',
    [JSON.stringify(lines), input.deliveryFee, input.promo?.kind ?? null, input.promo?.value ?? null, input.points ?? 0],
  );
  return rows[0]!.b;
}

describe('IT-P01 TypeScript ⇄ PostgreSQL billing parity', () => {
  it('agrees on 500 random orders to the centavo', async () => {
    const r = rng(20261210);
    for (let i = 0; i < 500; i++) {
      const input = randomInput(r);
      const ts = computeBill(input);
      const sql = await sqlBill(input);
      const ctx = JSON.stringify(input);
      expect(Number(sql.items_subtotal), ctx).toBe(ts.itemsSubtotal);
      expect(Number(sql.promo_discount), ctx).toBe(ts.promoDiscount);
      expect(Number(sql.points_discount), ctx).toBe(ts.pointsDiscount);
      expect(sql.points_capped, ctx).toBe(ts.pointsCapped);
      expect(Number(sql.total), ctx).toBe(ts.total);
      sql.lines.forEach((l, idx) => {
        expect(Number(l.line_total), ctx).toBe(ts.lines[idx]!.lineTotal);
        expect(Number(l.billable_qty), ctx).toBe(ts.lines[idx]!.billableQty);
      });
    }
  });

  it('agrees on washer loads for every weight from 0 to 60 kg in 0.01 kg steps', async () => {
    const { rows } = await db.query<{ kg: number; loads: number }>(
      'select (g / 100.0)::float8 as kg, public.calc_loads(g / 100.0, 7) as loads from generate_series(0, 6000) g',
    );
    const mismatches = rows.filter((row) => computeLoads(row.kg, 7) !== row.loads);
    expect(mismatches).toEqual([]);
  });
});
