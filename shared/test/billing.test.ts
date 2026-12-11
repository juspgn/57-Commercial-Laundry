import { describe, expect, it } from 'vitest';
import {
  computeBill, computeLoads, deductStock, isLowStock, maxRedeemablePoints, pointsEarned, supplyNeeded,
  type BillLineInput,
} from '../src/billing';

const wdf = (qty: number): BillLineInput => ({ kind: 'service', unitPrice: 35, minQty: 5, qty });
const ironing = (qty: number): BillLineInput => ({ kind: 'service', unitPrice: 15, minQty: 1, qty });
const conditioner: BillLineInput = { kind: 'addon', unitPrice: 20, minQty: 0, qty: 1 };

describe('computeBill — examples from the 57 Commercial Laundry proposal', () => {
  it('UT-B01 Figure 1: 8 kg Wash-Dry-Fold, pickup & delivery, SUKI10 → ₱302.00', () => {
    const bill = computeBill({ lines: [wdf(8)], deliveryFee: 50, promo: { kind: 'percent', value: 10 } });
    expect(bill).toMatchObject({ itemsSubtotal: 280, promoDiscount: 28, deliveryFee: 50, total: 302 });
  });

  it('UT-B02 Figure 3: 7.5 kg + extra fabric conditioner, walk-in → ₱282.50', () => {
    const bill = computeBill({ lines: [wdf(7.5), conditioner], deliveryFee: 0 });
    expect(bill.lines).toEqual([{ billableQty: 7.5, lineTotal: 262.5 }, { billableQty: 1, lineTotal: 20 }]);
    expect(bill.total).toBe(282.5);
  });
});

describe('computeBill — minimums, add-ons and fees', () => {
  it('UT-B03 bills the 5 kg minimum when the load is lighter', () => {
    expect(computeBill({ lines: [wdf(3)], deliveryFee: 0 }).lines[0]).toEqual({ billableQty: 5, lineTotal: 175 });
  });

  it('UT-B04 bills actual weight at or above the minimum', () => {
    expect(computeBill({ lines: [wdf(5)], deliveryFee: 0 }).total).toBe(175);
    expect(computeBill({ lines: [wdf(5.01)], deliveryFee: 0 }).total).toBe(175.35);
  });

  it('UT-B05 prices pieces and pairs per unit', () => {
    expect(computeBill({ lines: [ironing(10)], deliveryFee: 0 }).total).toBe(150);
    expect(computeBill({ lines: [{ kind: 'service', unitPrice: 180, minQty: 1, qty: 2 }], deliveryFee: 0 }).total).toBe(360);
  });

  it('UT-B06 add-ons are flat per order and ignore minimums', () => {
    expect(computeBill({ lines: [ironing(1), conditioner], deliveryFee: 0 }).total).toBe(35);
  });

  it('UT-B07 adds the delivery fee but never discounts it', () => {
    const bill = computeBill({ lines: [wdf(6)], deliveryFee: 30, promo: { kind: 'percent', value: 20 } });
    expect(bill).toMatchObject({ itemsSubtotal: 210, promoDiscount: 42, deliveryFee: 30, total: 198 });
  });
});

describe('computeBill — promos, points and rounding', () => {
  it('UT-B08 fixed promo is capped at the laundry subtotal (fee still charged)', () => {
    const bill = computeBill({ lines: [ironing(1)], deliveryFee: 50, promo: { kind: 'fixed', value: 50 } });
    expect(bill).toMatchObject({ itemsSubtotal: 15, promoDiscount: 15, total: 50 });
  });

  it('UT-B09 rounds percent discounts half-up to the centavo', () => {
    // 7.33 kg × ₱35 = ₱256.55; 10% = 25.655 → ₱25.66
    const bill = computeBill({ lines: [wdf(7.33)], deliveryFee: 0, promo: { kind: 'percent', value: 10 } });
    expect(bill).toMatchObject({ itemsSubtotal: 256.55, promoDiscount: 25.66, total: 230.89 });
  });

  it('UT-B10 rounds quantity × price half-up to the centavo', () => {
    // 7.33 × 35.50 = 260.215 → 260.22
    const bill = computeBill({ lines: [{ kind: 'service', unitPrice: 35.5, minQty: 5, qty: 7.33 }], deliveryFee: 0 });
    expect(bill.total).toBe(260.22);
  });

  it('UT-B11 redeems 100 points for ₱50 after the promo', () => {
    const bill = computeBill({ lines: [wdf(9)], deliveryFee: 50, points: 100, promo: { kind: 'percent', value: 10 } });
    expect(bill).toMatchObject({ itemsSubtotal: 315, promoDiscount: 31.5, pointsDiscount: 50, pointsCapped: false, total: 283.5 });
  });

  it('UT-B12 caps points at what is left and flags it', () => {
    const bill = computeBill({ lines: [ironing(4)], deliveryFee: 30, points: 200 });
    expect(bill).toMatchObject({ itemsSubtotal: 60, pointsDiscount: 60, pointsCapped: true, total: 30 });
  });

  it('UT-B13 never produces a negative total', () => {
    const bill = computeBill({ lines: [ironing(1)], deliveryFee: 0, promo: { kind: 'percent', value: 100 }, points: 1000 });
    expect(bill.total).toBe(0);
    expect(bill.pointsDiscount).toBe(0);
  });

  it('UT-B14 is exact for many small items (no floating-point drift)', () => {
    const bill = computeBill({ lines: Array.from({ length: 10 }, () => ({ kind: 'service' as const, unitPrice: 0.1, minQty: 0, qty: 3 })), deliveryFee: 0 });
    expect(bill.total).toBe(3);
  });
});

describe('loads, supplies and loyalty', () => {
  it.each([
    [0, 1], [5, 1], [7, 1], [7.01, 2], [14, 2], [14.01, 3], [21, 3], [50, 8],
  ])('UT-L01 %s kg → %s load(s) at 7 kg/load', (kg, loads) => {
    expect(computeLoads(kg)).toBe(loads);
  });

  it('UT-L02 honours a custom kg-per-load setting and rejects zero', () => {
    expect(computeLoads(16, 8)).toBe(2);
    expect(() => computeLoads(5, 0)).toThrow(RangeError);
  });

  it('UT-L03 computes supply needed per load without float noise', () => {
    expect(supplyNeeded(0.1, 3)).toBe(0.3);
    expect(supplyNeeded(0.08, 2)).toBe(0.16);
  });

  it('UT-L04 never deducts below zero and reports the shortfall', () => {
    expect(deductStock(18.1, 0.3)).toEqual({ stockAfter: 17.8, shortfall: 0 });
    expect(deductStock(0.2, 0.3)).toEqual({ stockAfter: 0, shortfall: 0.1 });
  });

  it.each([
    [8, 8, true], [8.01, 8, false], [5.48, 8, true], [0, 0, true], [140, 100, false],
  ])('UT-S01 stock %s with reorder level %s → low stock %s', (stock, level, low) => {
    expect(isLowStock(stock, level)).toBe(low);
  });

  it.each([
    [302, 6], [49.99, 0], [50, 1], [99.99, 1], [0, 0], [282.5, 5],
  ])('UT-P01 completed total ₱%s earns %s point(s)', (total, pts) => {
    expect(pointsEarned(total)).toBe(pts);
  });

  it('UT-P02 suggests the largest redeemable block', () => {
    expect(maxRedeemablePoints(250, 200)).toBe(200);
    expect(maxRedeemablePoints(120, 30)).toBe(0);
    expect(maxRedeemablePoints(99, 500)).toBe(0);
  });
});
