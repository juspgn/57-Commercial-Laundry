// API response shapes (snake_case, exactly as the database returns them as JSON).
import type {
  Fulfillment, MachineStatus, MachineType, OrderStatus, PaymentKind, PaymentMethod, PaymentState, PaymentStatus,
  PromoKind, Role, ServiceKind, ServiceUnit, SupplyUnit,
} from './constants';

export interface Profile {
  id: string;
  full_name: string;
  mobile: string | null;
  email: string | null;
  role: Role;
  is_active: boolean;
}

export interface Address {
  id: string;
  label: string;
  house_street: string;
  barangay: string;
  city: string;
  landmark: string | null;
  is_default: boolean;
}

export interface Me extends Profile {
  points_balance: number;
  addresses: Address[];
}

export interface ShopSettings {
  shop_name: string;
  fee_walk_in: number;
  fee_pickup_delivery: number;
  fee_delivery_only: number;
  kg_per_load: number;
  peso_per_point: number;
  redeem_block_points: number;
  redeem_block_value: number;
  timezone: string;
  time_slots: string[];
}

export interface Service {
  id: string;
  name: string;
  kind: ServiceKind;
  unit: ServiceUnit;
  price: number;
  min_qty: number;
  description: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface Promo {
  id: string;
  code: string;
  kind: PromoKind;
  value: number;
  note: string | null;
  min_subtotal: number;
  weekday: number | null;
  first_order_only: boolean;
  max_uses: number | null;
  times_used: number;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
}

export interface OrderItem {
  id: string;
  order_id: string;
  service_id: string;
  service_name: string;
  kind: ServiceKind;
  unit: ServiceUnit;
  unit_price: number;
  min_qty: number;
  estimated_qty: number;
  actual_qty: number | null;
  billable_qty: number;
  line_total: number;
}

export interface Payment {
  id: string;
  order_id: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  wallet_number: string | null;
  reference_no: string | null;
  state: PaymentState;
  recorded_by: string | null;
  verified_by: string | null;
  verified_at: string | null;
  note: string | null;
  created_at: string;
}

export interface Order {
  id: string;
  claim_code: string;
  customer_id: string | null;
  customer_name: string;
  customer_mobile: string | null;
  channel: 'app' | 'counter';
  fulfillment: Fulfillment;
  status: OrderStatus;
  addr_house_street: string | null;
  addr_barangay: string | null;
  addr_city: string | null;
  addr_landmark: string | null;
  schedule_date: string | null;
  time_slot: string | null;
  payment_method: PaymentMethod;
  promo_code: string | null;
  /** promo snapshot taken when the order was placed (re-used when the weight changes) */
  promo_kind: PromoKind | null;
  promo_value: number | null;
  points_redeemed: number;
  items_subtotal: number;
  promo_discount: number;
  points_discount: number;
  delivery_fee: number;
  total_amount: number;
  estimated_total: number;
  bill_is_final: boolean;
  amount_paid: number;
  payment_status: PaymentStatus;
  loads: number | null;
  notes: string | null;
  handled_by: string | null;
  received_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Board/list rows: the order plus the few joined fields the cards show. */
export interface OrderSummary extends Order {
  balance: number;
  summary: string; // e.g. "Wash-Dry-Fold: 6 kg + add-ons"
  machine_code: string | null;
  pending_payments: number;
  /** 1–5 stars once the customer has rated the order, else null */
  rating: number | null;
}

export interface SupplyDeduction {
  supply: string;
  unit: SupplyUnit;
  used: number;
  stock_after: number;
  shortfall: number;
}

export interface TransitionInfo {
  from: OrderStatus;
  to: OrderStatus;
  machine: string | null;
  freed_machine: string | null;
  loads: number | null;
  supply_deductions: SupplyDeduction[];
  low_stock: { supply: string; stock: number; reorder_level: number; unit: SupplyUnit }[];
  points_awarded: number;
}

export interface OrderDetail extends Order {
  balance: number;
  refund_due: number;
  items: OrderItem[];
  payments: Payment[];
  machine: { id: string; code: string; type: MachineType } | null;
  handled_by_name: string | null;
  feedback: { rating: number; comment: string | null; created_at: string } | null;
  next_statuses: OrderStatus[];
  transition?: TransitionInfo;
}

export interface QuoteLine {
  service_id: string;
  service_name: string;
  kind: ServiceKind;
  unit: ServiceUnit;
  unit_price: number;
  min_qty: number;
  qty: number;
  billable_qty: number;
  line_total: number;
}

export interface Quote {
  lines: QuoteLine[];
  bill: {
    items_subtotal: number;
    promo_discount: number;
    points_discount: number;
    points_capped: boolean;
    delivery_fee: number;
    total: number;
  };
  promo: { id: string; code: string; kind: PromoKind; value: number; note: string | null } | null;
  points_balance: number | null;
}

export interface Machine {
  id: string;
  code: string;
  type: MachineType;
  status: MachineStatus;
  current_order_id: string | null;
  claim_code: string | null;
  capacity_kg: number;
  notes: string | null;
  updated_at: string;
}

export interface Supply {
  id: string;
  name: string;
  unit: SupplyUnit;
  stock: number;
  reorder_level: number;
  use_per_load: number;
  cost_per_unit: number;
  is_low_stock: boolean;
  is_active: boolean;
}

export interface NotificationItem {
  id: string;
  order_id: string | null;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

export interface LoyaltyEntry {
  id: number;
  order_id: string | null;
  kind: 'earn' | 'redeem' | 'reversal' | 'adjustment';
  points: number;
  note: string | null;
  created_at: string;
}

export interface ActivityLog {
  id: number;
  actor_name: string | null;
  actor_role: Role | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface CustomerRow {
  id: string;
  full_name: string;
  mobile: string | null;
  email: string | null;
  address: string | null;
  total_orders: number;
  total_spent: number;
  points: number;
  last_order_at: string | null;
}

export interface FeedbackRow {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  claim_code: string;
  order_id: string;
  customer_name: string;
  staff_name: string | null;
}

export interface DashboardSummary {
  date: string;
  sales_today: number;
  paid_orders_today: number;
  unpaid_total: number;
  orders_booked: number;
  orders_in_process: number;
  ready_unclaimed: number;
  out_for_delivery: number;
  pending_payments: number;
  refunds_due: number;
  low_stock_count: number;
  low_stock: { id: string; name: string; stock: number; reorder_level: number; unit: SupplyUnit }[];
  sales_by_day: { date: string; total: number }[];
  orders_by_service: { service: string; orders: number }[];
  payments_by_method: { method: PaymentMethod; total: number }[];
  average_rating: number | null;
  rating_count: number;
  recent_activity: Pick<ActivityLog, 'id' | 'actor_name' | 'actor_role' | 'action' | 'summary' | 'created_at'>[];
}

export interface Page<T> {
  data: T[];
  next_cursor: string | null;
}
