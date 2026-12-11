// Input validation shared by mobile forms (inline errors) and the API (request bodies).
// The database enforces the same rules again with CHECK constraints — never trust one layer.
import { z } from 'zod';
import {
  FULFILLMENT_TYPES, MACHINE_STATUSES, ORDER_STATUSES, PAYMENT_KINDS, PAYMENT_METHODS, ROLES, SUPPLY_UNITS,
} from './constants';

// ---------- Primitive rules (also used for live, per-keystroke validation) ----------
export const MOBILE_RE = /^09\d{9}$/;
export const REFERENCE_RE = /^\d{8,13}$/;
export const CLAIM_CODE_RE = /^LND-\d{4,}$/;
export const PROMO_CODE_RE = /^[A-Z0-9]{3,20}$/;

/** Removes spaces and dashes people type in numbers: "0917 123-4567" → "09171234567". */
export const digitsOnly = (value: string): string => value.replace(/[\s-]/g, '');

export function validateMobile(value: string): string | null {
  const v = digitsOnly(value);
  if (!v) return 'Mobile number is required';
  if (!/^\d+$/.test(v)) return 'Use digits only';
  if (!v.startsWith('09')) return 'Must start with 09';
  if (v.length !== 11) return `Must be 11 digits (you entered ${v.length})`;
  return null;
}

export function validateReference(value: string): string | null {
  const v = digitsOnly(value);
  if (!v) return 'Reference no. is required';
  if (!/^\d+$/.test(v)) return 'Use digits only';
  if (v.length < 8 || v.length > 13) return `Must be 8 to 13 digits (you entered ${v.length})`;
  return null;
}

/** "lnd 142", "LND-142", "lnd-0142" → "LND-0142"; returns null when it cannot be a claim code. */
export function normalizeClaimCode(value: string): string | null {
  const m = value.trim().toUpperCase().match(/^(?:LND)?[\s-]*(\d{1,6})$/);
  if (!m?.[1]) return null;
  return `LND-${m[1].padStart(4, '0')}`;
}

export const hasAtMostDecimals = (n: number, places: number): boolean =>
  Math.abs(Math.round(n * 10 ** places) - n * 10 ** places) < 1e-6;

// ---------- Reusable zod pieces ----------
const id = z.uuid('Invalid id');
const mobile = z.string().transform(digitsOnly).pipe(z.string().regex(MOBILE_RE, 'Mobile number must be 11 digits starting with 09'));
const reference = z.string().transform(digitsOnly).pipe(z.string().regex(REFERENCE_RE, 'Reference no. must be 8 to 13 digits'));
const money = z.number().positive('Amount must be greater than ₱0').max(100_000, 'Amount is too large')
  .refine((n) => hasAtMostDecimals(n, 2), 'Use at most 2 decimal places');
const qty = z.number().positive('Quantity must be greater than 0').max(500, 'Quantity is too large')
  .refine((n) => hasAtMostDecimals(n, 2), 'Use at most 2 decimal places');
const trimmed = (min: number, max: number, label: string) =>
  z.string().trim().min(min, `${label} must be at least ${min} characters`).max(max, `${label} must be at most ${max} characters`);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const addressSchema = z.object({
  house_street: trimmed(3, 120, 'House/unit no. and street'),
  barangay: trimmed(2, 80, 'Barangay'),
  city: trimmed(2, 80, 'City'),
  landmark: z.string().trim().max(120).optional().nullable(),
});
export const savedAddressSchema = addressSchema.extend({
  label: z.string().trim().max(30).default('Home'),
  is_default: z.boolean().optional(),
});

export const eWalletPaymentSchema = z.object({
  method: z.enum(['GCash', 'Maya']),
  wallet_number: mobile,
  reference_no: reference,
  amount: money.optional(),
});

// ---------- Orders ----------
export const orderItemSchema = z.object({ service_id: id, qty: qty.optional() });

const orderBase = z.object({
  fulfillment: z.enum(FULFILLMENT_TYPES),
  items: z.array(orderItemSchema).min(1, 'Choose at least one service').max(10),
  promo_code: z.string().trim().toUpperCase().regex(PROMO_CODE_RE, 'Promo codes are 3–20 letters or digits').optional().or(z.literal('')),
  points_to_redeem: z.number().int().min(0).max(100_000).optional(),
  customer_id: id.optional(),
});

export const quoteOrderSchema = orderBase;

export const createOrderSchema = orderBase.extend({
  customer_name: trimmed(2, 100, 'Name').optional(),
  customer_mobile: mobile.optional(),
  address_id: id.optional(),
  address: addressSchema.optional(),
  save_address: z.boolean().optional(),
  schedule_date: isoDate.optional(),
  time_slot: z.string().max(30).optional(),
  payment_method: z.enum(PAYMENT_METHODS).optional(),
  payment: eWalletPaymentSchema.optional(),
  notes: z.string().trim().max(300).optional(),
}).superRefine((o, ctx) => {
  if (o.fulfillment !== 'Walk-in' && !o.address_id && !o.address) {
    ctx.addIssue({ code: 'custom', path: ['address'], message: 'Street, barangay and city are required for pickup or delivery' });
  }
  if (o.payment && o.payment_method && o.payment.method !== o.payment_method) {
    ctx.addIssue({ code: 'custom', path: ['payment', 'method'], message: 'Payment details do not match the chosen payment method' });
  }
});

export const weighOrderSchema = z.object({
  items: z.array(z.object({ item_id: id, actual_qty: qty })).min(1, 'Enter the actual weight or count'),
});

export const advanceStatusSchema = z.object({
  next_status: z.enum(ORDER_STATUSES),
  expected_status: z.enum(ORDER_STATUSES).optional(),
});

export const cancelOrderSchema = z.object({ reason: z.string().trim().max(200).optional() });

// ---------- Payments ----------
export const recordPaymentSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  amount: money,
  kind: z.enum(PAYMENT_KINDS).default('Payment'),
  wallet_number: z.string().optional(),
  reference_no: z.string().optional(),
  note: z.string().trim().max(200).optional(),
}).superRefine((p, ctx) => {
  if (p.method === 'Cash') return;
  if (!p.wallet_number || !MOBILE_RE.test(digitsOnly(p.wallet_number))) {
    ctx.addIssue({ code: 'custom', path: ['wallet_number'], message: `${p.method} number must be 11 digits starting with 09` });
  }
  if (!p.reference_no || !REFERENCE_RE.test(digitsOnly(p.reference_no))) {
    ctx.addIssue({ code: 'custom', path: ['reference_no'], message: 'Reference no. must be 8 to 13 digits' });
  }
});

export const reviewPaymentSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(200).optional() });

// ---------- Machines & inventory ----------
export const machineStatusSchema = z.object({
  status: z.enum(MACHINE_STATUSES).refine((s) => s !== 'In Use', 'In Use is set automatically'),
  note: z.string().trim().max(200).optional(),
});

export const restockSchema = z.object({
  qty: z.number().positive('Quantity must be greater than 0').max(10_000)
    .refine((n) => hasAtMostDecimals(n, 3), 'Use at most 3 decimal places'),
  note: z.string().trim().max(200).optional(),
});

const nonNeg = (label: string) => z.number().min(0, `${label} cannot be negative`).max(100_000);
export const createSupplySchema = z.object({
  name: trimmed(2, 60, 'Item name'),
  unit: z.enum(SUPPLY_UNITS),
  stock: nonNeg('Starting stock'),
  reorder_level: nonNeg('Reorder level'),
  use_per_load: nonNeg('Use per load'),
  cost_per_unit: nonNeg('Cost per unit'),
});
export const updateSupplySchema = createSupplySchema.partial().extend({ note: z.string().trim().max(200).optional() });

// ---------- Catalog ----------
export const createServiceSchema = z.object({
  name: trimmed(2, 60, 'Service name'),
  kind: z.enum(['service', 'addon']).default('service'),
  unit: z.enum(['kg', 'pc', 'pair', 'order']),
  price: money,
  min_qty: z.number().min(0).max(100).optional(),
  description: z.string().trim().max(200).optional(),
  sort_order: z.number().int().min(0).max(1000).optional(),
}).superRefine((s, ctx) => {
  if ((s.kind === 'addon') !== (s.unit === 'order')) {
    ctx.addIssue({ code: 'custom', path: ['unit'], message: 'Add-ons are priced per order; services per kg, pc or pair' });
  }
});
export const updateServiceSchema = z.object({
  name: trimmed(2, 60, 'Service name').optional(),
  unit: z.enum(['kg', 'pc', 'pair', 'order']).optional(),
  price: money.optional(),
  min_qty: z.number().min(0).max(100).optional(),
  description: z.string().trim().max(200).optional(),
  sort_order: z.number().int().min(0).max(1000).optional(),
});

export const createPromoSchema = z.object({
  code: z.string().trim().toUpperCase().regex(PROMO_CODE_RE, 'Promo codes are 3–20 letters or digits'),
  kind: z.enum(['percent', 'fixed']),
  value: money,
  note: z.string().trim().max(120).optional(),
  min_subtotal: z.number().min(0).max(100_000).optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  first_order_only: z.boolean().optional(),
  max_uses: z.number().int().positive().optional(),
  starts_at: z.iso.datetime({ offset: true }).optional(),
  ends_at: z.iso.datetime({ offset: true }).optional(),
}).superRefine((p, ctx) => {
  if (p.kind === 'percent' && p.value > 100) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percent discounts cannot exceed 100%' });
  }
  if (p.starts_at && p.ends_at && p.ends_at <= p.starts_at) {
    ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'End must be after start' });
  }
});

// ---------- People, feedback, devices ----------
export const feedbackSchema = z.object({
  rating: z.number().int().min(1, 'Rate 1 to 5 stars').max(5, 'Rate 1 to 5 stars'),
  comment: z.string().trim().max(500, 'Keep comments under 500 characters').optional(),
});

export const updateProfileSchema = z.object({
  full_name: trimmed(2, 100, 'Name').optional(),
  mobile: mobile.optional(),
});

export const setRoleSchema = z.object({ role: z.enum(ROLES) });

export const deviceTokenSchema = z.object({
  token: z.string().min(10).max(300),
  platform: z.enum(['ios', 'android', 'web']),
});

export type CreateOrderInput = z.input<typeof createOrderSchema>;
export type QuoteOrderInput = z.input<typeof quoteOrderSchema>;
export type RecordPaymentInput = z.input<typeof recordPaymentSchema>;
export type CreateSupplyInput = z.input<typeof createSupplySchema>;
export type CreateServiceInput = z.input<typeof createServiceSchema>;
export type CreatePromoInput = z.input<typeof createPromoSchema>;

/** Flattens zod issues into { field: message } for forms and API error bodies. */
export function issuesToFieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || '_';
    out[key] ??= issue.message;
  }
  return out;
}
