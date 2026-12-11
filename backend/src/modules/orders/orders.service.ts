import type { OrderDetail, OrderStatus, OrderSummary, Page } from '@labahub/shared';
import type { AuthUser } from '../../auth';
import type { Queryable } from '../../db/db';
import { AppError } from '../../errors';
import { decodeCursor, encodeCursor, escapeLike } from '../../http';

/** One board/list row: the order plus balance, a one-line summary, its machine, pending payments and rating. */
const ORDER_ROW = `to_jsonb(o) || jsonb_build_object(
  'balance', greatest(o.total_amount - o.amount_paid, 0),
  'summary', coalesce((select string_agg(i.service_name || ': ' || trim_scale(coalesce(i.actual_qty, i.estimated_qty))::text
                                          || ' ' || i.unit::text, ', ' order by i.created_at, i.id)
                       from public.order_items i where i.order_id = o.id and i.kind = 'service'), '')
             || case when exists (select 1 from public.order_items a where a.order_id = o.id and a.kind = 'addon')
                     then ' + add-ons' else '' end,
  'machine_code', (select m.code from public.machines m where m.current_order_id = o.id),
  'pending_payments', (select count(*) from public.payments p where p.order_id = o.id and p.state = 'Pending'),
  'rating', (select f.rating from public.feedback f where f.order_id = o.id))`;

const ISO_US = `to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export interface ListOrdersFilter {
  customerId?: string;
  statuses?: OrderStatus[];
  q?: string;
  cursor?: string;
  limit: number;
  sort: 'newest' | 'oldest';
}

export async function listOrders(db: Queryable, f: ListOrdersFilter): Promise<Page<OrderSummary>> {
  const cursor = decodeCursor(f.cursor);
  // Statuses travel as text[] and are cast in SQL: drivers serialize JS arrays reliably for
  // built-in array types, but not always for custom enum arrays (PGlite sends "a,b").
  const asc = f.sort === 'oldest';
  const { rows } = await db.query<{ row: OrderSummary; created: string }>(
    `select ${ORDER_ROW} as row, ${ISO_US} as created
       from public.orders o
      where ($1::uuid is null or o.customer_id = $1::uuid)
        and ($2::text[] is null or o.status = any ($2::text[]::public.order_status[]))
        and ($3::text is null or lower(o.claim_code) like $3 or lower(o.customer_name) like $3 or o.customer_mobile like $3)
        and ($4::timestamptz is null or (o.created_at, o.id) ${asc ? '>' : '<'} ($4::timestamptz, $5::uuid))
      order by o.created_at ${asc ? 'asc' : 'desc'}, o.id ${asc ? 'asc' : 'desc'}
      limit $6`,
    [
      f.customerId ?? null,
      f.statuses?.length ? f.statuses : null,
      f.q ? `%${escapeLike(f.q.trim().toLowerCase())}%` : null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      f.limit + 1,
    ],
  );
  const page = rows.slice(0, f.limit);
  const last = page[page.length - 1];
  return {
    data: page.map((r) => r.row),
    next_cursor: rows.length > f.limit && last ? encodeCursor(last.created, last.row.id) : null,
  };
}

/** Full order; customers can only open their own (others look like "not found"). */
export async function getOrder(db: Queryable, user: AuthUser, by: { id?: string; code?: string }): Promise<OrderDetail> {
  const { rows } = await db.query<{ data: OrderDetail | null }>(
    `select public.order_json(o.id) as data from public.orders o
      where ($1::uuid is null or o.id = $1::uuid) and ($2::text is null or o.claim_code = $2)`,
    [by.id ?? null, by.code ?? null],
  );
  const order = rows[0]?.data;
  if (!order || (user.role === 'Customer' && order.customer_id !== user.id)) {
    throw new AppError('ORDER_NOT_FOUND', 'Order not found');
  }
  return order;
}

export interface PublicTracking {
  claim_code: string;
  status: OrderStatus;
  fulfillment: string;
  payment_status: string;
  total_amount: number;
  balance: number;
  bill_is_final: boolean;
  summary: string;
  area: string | null;
  created_at: string;
  received_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

/**
 * Public claim-code tracking for walk-in customers without the app. Claim codes are
 * sequential, so the last 4 digits of the order's mobile number are required to stop
 * enumeration; the response carries no name, phone or street address.
 */
export async function trackPublic(db: Queryable, code: string, last4: string): Promise<PublicTracking> {
  const { rows } = await db.query<{ data: PublicTracking; mobile: string | null }>(
    `select o.customer_mobile as mobile, jsonb_build_object(
        'claim_code', o.claim_code, 'status', o.status, 'fulfillment', o.fulfillment,
        'payment_status', o.payment_status, 'total_amount', o.total_amount,
        'balance', greatest(o.total_amount - o.amount_paid, 0), 'bill_is_final', o.bill_is_final,
        'summary', (${ORDER_ROW}) ->> 'summary',
        'area', case when o.addr_barangay is null then null else o.addr_barangay || ', ' || o.addr_city end,
        'created_at', o.created_at, 'received_at', o.received_at, 'completed_at', o.completed_at,
        'updated_at', o.updated_at) as data
       from public.orders o where o.claim_code = $1`,
    [code],
  );
  const row = rows[0];
  if (!row || !row.mobile || row.mobile.slice(-4) !== last4) {
    throw new AppError('ORDER_NOT_FOUND', 'No order matches that claim code and mobile number');
  }
  return row.data;
}

export async function listPendingPayments(db: Queryable) {
  const { rows } = await db.query<{ data: unknown[] }>(
    `select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('claim_code', o.claim_code, 'customer_name', o.customer_name,
                                'order_total', o.total_amount, 'order_status', o.status) order by p.created_at), '[]'::jsonb) as data
       from public.payments p join public.orders o on o.id = p.order_id
      where p.state = 'Pending'`,
  );
  return rows[0]!.data;
}
