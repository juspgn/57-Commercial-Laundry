// Domain constants shared by the API, the mobile app and the tests.
// Mirrors the PostgreSQL enums in supabase/migrations/20261210000001_core_schema.sql.

export const ROLES = ['Customer', 'Staff', 'Admin'] as const;
export type Role = (typeof ROLES)[number];

export const ORDER_STATUSES = [
  'Booked',
  'Received',
  'Washing',
  'Drying',
  'Folding',
  'Ready for Pickup',
  'Out for Delivery',
  'Completed',
  'Cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_STATUSES: readonly OrderStatus[] = [
  'Booked', 'Received', 'Washing', 'Drying', 'Folding', 'Ready for Pickup', 'Out for Delivery',
];

export const FULFILLMENT_TYPES = ['Walk-in', 'Pickup & Delivery', 'Delivery Only'] as const;
export type Fulfillment = (typeof FULFILLMENT_TYPES)[number];

export const PAYMENT_METHODS = ['Cash', 'GCash', 'Maya'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const E_WALLETS: readonly PaymentMethod[] = ['GCash', 'Maya'];

export const PAYMENT_KINDS = ['Payment', 'Refund'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export type PaymentState = 'Pending' | 'Verified' | 'Rejected';
export type PaymentStatus = 'Paid' | 'Partial' | 'Unpaid';

export const MACHINE_STATUSES = ['Available', 'In Use', 'Maintenance'] as const;
export type MachineStatus = (typeof MACHINE_STATUSES)[number];
export type MachineType = 'Washer' | 'Dryer';

export type ServiceUnit = 'kg' | 'pc' | 'pair' | 'order';
export type ServiceKind = 'service' | 'addon';
export type PromoKind = 'percent' | 'fixed';
export const SUPPLY_UNITS = ['L', 'mL', 'kg', 'g', 'pcs', 'pack'] as const;
export type SupplyUnit = (typeof SUPPLY_UNITS)[number];

/** Defaults; the live values come from the shop_settings table (GET /settings). */
export const DEFAULT_SETTINGS = {
  fees: { 'Walk-in': 0, 'Pickup & Delivery': 50, 'Delivery Only': 30 } as Record<Fulfillment, number>,
  kgPerLoad: 7,
  pesoPerPoint: 50,
  redeemBlockPoints: 100,
  redeemBlockValue: 50,
  timezone: 'Asia/Manila',
  timeSlots: ['8–10 AM', '10 AM–12 NN', '1–3 PM', '3–5 PM'],
} as const;

/** Same rules as public.allowed_next_statuses() in SQL. */
export function nextStatuses(status: OrderStatus, fulfillment: Fulfillment): OrderStatus[] {
  switch (status) {
    case 'Booked':
      return ['Received', 'Cancelled'];
    case 'Received':
      return ['Washing'];
    case 'Washing':
      return ['Drying'];
    case 'Drying':
      return ['Folding'];
    case 'Folding':
      return fulfillment === 'Walk-in' ? ['Ready for Pickup'] : ['Out for Delivery'];
    case 'Ready for Pickup':
    case 'Out for Delivery':
      return ['Completed'];
    default:
      return [];
  }
}

/** The forward (non-cancel) step the order board's primary button offers. */
export function primaryNextStatus(status: OrderStatus, fulfillment: Fulfillment): OrderStatus | null {
  return nextStatuses(status, fulfillment).find((s) => s !== 'Cancelled') ?? null;
}

/** Timeline shown to customers; the release step depends on how the order is returned. */
export function statusTimeline(fulfillment: Fulfillment): OrderStatus[] {
  return [
    'Booked', 'Received', 'Washing', 'Drying', 'Folding',
    fulfillment === 'Walk-in' ? 'Ready for Pickup' : 'Out for Delivery',
    'Completed',
  ];
}
