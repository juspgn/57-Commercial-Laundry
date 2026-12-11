// Billing, load and loyalty math. Integer centavo arithmetic so results are exact and
// identical to public.calc_bill() / calc_loads() in PostgreSQL (verified by the parity test
// in backend/test/integration/billing-parity.test.ts).
import { DEFAULT_SETTINGS, type PromoKind, type ServiceKind } from './constants';

export interface BillLineInput {
  kind: ServiceKind;
  unitPrice: number; // pesos, ≤ 2 decimals
  minQty: number; // kg/pc minimum (ignored for add-ons)
  qty: number; // estimated or actual quantity, ≤ 2 decimals
}

export interface BillInput {
  lines: BillLineInput[];
  deliveryFee: number;
  promo?: { kind: PromoKind; value: number } | null;
  points?: number;
  redeemBlockPoints?: number;
  redeemBlockValue?: number;
}

export interface BillLineResult {
  billableQty: number;
  lineTotal: number;
}

export interface BillResult {
  lines: BillLineResult[];
  itemsSubtotal: number;
  promoDiscount: number;
  pointsDiscount: number;
  /** true when the redeemed points are worth more than what is left to discount */
  pointsCapped: boolean;
  deliveryFee: number;
  total: number;
}

/** pesos/quantities (≤ 2 decimals) → integer hundredths */
export const toHundredths = (n: number): number => Math.round(n * 100);
const fromCents = (c: number): number => c / 100;
/** round(x / d) half-up for non-negative integers, without floating-point error */
const divRoundHalfUp = (x: number, d: number): number => Math.floor((x + d / 2) / d);

export function computeBill(input: BillInput): BillResult {
  const blockPoints = input.redeemBlockPoints ?? DEFAULT_SETTINGS.redeemBlockPoints;
  const blockValueC = toHundredths(input.redeemBlockValue ?? DEFAULT_SETTINGS.redeemBlockValue);

  let subtotalC = 0;
  const lines = input.lines.map((line) => {
    const qtyH = toHundredths(line.qty);
    const billableH = line.kind === 'addon' ? qtyH : Math.max(qtyH, toHundredths(line.minQty));
    const lineC = divRoundHalfUp(billableH * toHundredths(line.unitPrice), 100);
    subtotalC += lineC;
    return { billableQty: billableH / 100, lineTotal: fromCents(lineC) };
  });

  let promoC = 0;
  if (input.promo?.kind === 'percent') {
    promoC = divRoundHalfUp(subtotalC * toHundredths(input.promo.value), 10_000);
  } else if (input.promo?.kind === 'fixed') {
    promoC = Math.min(toHundredths(input.promo.value), subtotalC);
  }

  const points = Math.max(0, Math.trunc(input.points ?? 0));
  const pointsValueC = Math.floor(points / blockPoints) * blockValueC;
  const pointsC = points > 0 ? Math.min(pointsValueC, subtotalC - promoC) : 0;
  const feeC = toHundredths(input.deliveryFee);

  return {
    lines,
    itemsSubtotal: fromCents(subtotalC),
    promoDiscount: fromCents(promoC),
    pointsDiscount: fromCents(pointsC),
    pointsCapped: pointsC < pointsValueC,
    deliveryFee: fromCents(feeC),
    total: fromCents(subtotalC - promoC - pointsC + feeC),
  };
}

/** Washer loads: ceil(kg / kgPerLoad), at least 1 (piece-only orders still take one load). */
export function computeLoads(totalKg: number, kgPerLoad: number = DEFAULT_SETTINGS.kgPerLoad): number {
  const kgH = Math.max(0, toHundredths(totalKg));
  const perH = toHundredths(kgPerLoad);
  if (perH <= 0) throw new RangeError('kgPerLoad must be positive');
  return Math.max(1, Math.floor((kgH + perH - 1) / perH));
}

/** Supply needed for N loads, rounded to 3 decimals like NUMERIC(12,3). */
export function supplyNeeded(usePerLoad: number, loads: number): number {
  return Math.round(usePerLoad * loads * 1000) / 1000;
}

/** Stock after a deduction never goes below zero; the shortfall is reported instead. */
export function deductStock(stock: number, need: number): { stockAfter: number; shortfall: number } {
  const s = Math.round(stock * 1000);
  const n = Math.round(need * 1000);
  return { stockAfter: Math.max(s - n, 0) / 1000, shortfall: Math.max(n - s, 0) / 1000 };
}

/** Low stock = at or below the reorder level (same as the generated column is_low_stock). */
export const isLowStock = (stock: number, reorderLevel: number): boolean => stock <= reorderLevel;

/** 1 point per ₱50 of a completed order's total (floor). */
export function pointsEarned(total: number, pesoPerPoint: number = DEFAULT_SETTINGS.pesoPerPoint): number {
  if (total <= 0) return 0;
  return Math.floor(toHundredths(total) / toHundredths(pesoPerPoint));
}

/** Largest redeemable multiple of the block size that fits both the balance and the bill. */
export function maxRedeemablePoints(
  balance: number,
  discountableAmount: number,
  blockPoints: number = DEFAULT_SETTINGS.redeemBlockPoints,
  blockValue: number = DEFAULT_SETTINGS.redeemBlockValue,
): number {
  const byBalance = Math.floor(balance / blockPoints);
  const byBill = Math.floor(toHundredths(discountableAmount) / toHundredths(blockValue));
  return Math.max(0, Math.min(byBalance, byBill)) * blockPoints;
}
