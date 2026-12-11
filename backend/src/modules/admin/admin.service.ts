import type { ActivityLog, CustomerRow, FeedbackRow, Page } from '@labahub/shared';
import type { Queryable } from '../../db/db';
import { AppError } from '../../errors';
import { escapeLike } from '../../http';

export async function listCustomers(db: Queryable, q?: string): Promise<CustomerRow[]> {
  const { rows } = await db.query<{ data: CustomerRow[] }>(
    `select coalesce(jsonb_agg(to_jsonb(c) order by c.full_name), '[]'::jsonb) as data
       from public.admin_customer_directory c
      where $1::text is null or lower(c.full_name) like $1 or c.mobile like $1 or lower(c.email) like $1`,
    [q ? `%${escapeLike(q.trim().toLowerCase())}%` : null],
  );
  return rows[0]!.data;
}

export async function getCustomer(db: Queryable, id: string) {
  const { rows } = await db.query<{ data: unknown }>(
    `select to_jsonb(c) || jsonb_build_object(
        'addresses', coalesce((select jsonb_agg(to_jsonb(a) order by a.is_default desc, a.created_at)
                               from public.addresses a where a.profile_id = c.id), '[]'::jsonb),
        'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'claim_code', o.claim_code, 'status', o.status,
                                   'total_amount', o.total_amount, 'payment_status', o.payment_status, 'created_at', o.created_at)
                                   order by o.created_at desc)
                            from public.orders o where o.customer_id = c.id), '[]'::jsonb),
        'ledger', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at desc)
                            from public.loyalty_ledger l where l.profile_id = c.id), '[]'::jsonb)) as data
       from public.admin_customer_directory c where c.id = $1`,
    [id],
  );
  if (!rows[0]) throw new AppError('CUSTOMER_NOT_FOUND', 'Customer not found');
  return rows[0].data;
}

/** Staff counter lookup: link a walk-in to an account by mobile number (for points). */
export async function lookupCustomerByMobile(db: Queryable, mobile: string) {
  const { rows } = await db.query<{ data: unknown }>(
    `select jsonb_build_object('id', p.id, 'full_name', p.full_name, 'mobile', p.mobile,
                               'points_balance', public.points_balance(p.id)) as data
       from public.profiles p where p.mobile = $1 and p.role = 'Customer' and p.is_active`,
    [mobile],
  );
  return rows[0]?.data ?? null;
}

export async function listFeedback(db: Queryable, limit: number): Promise<FeedbackRow[]> {
  const { rows } = await db.query<{ data: FeedbackRow[] }>(
    `select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at desc), '[]'::jsonb) as data
       from (select * from public.admin_feedback_list order by created_at desc limit $1) f`,
    [limit],
  );
  return rows[0]!.data;
}

export interface ActivityFilter {
  action?: string;      // exact ("payment.recorded") or prefix ("payment.")
  entityType?: string;
  q?: string;
  beforeId?: number;
  limit: number;
}

export async function listActivity(db: Queryable, f: ActivityFilter): Promise<Page<ActivityLog>> {
  const { rows } = await db.query<{ row: ActivityLog }>(
    `select to_jsonb(a) as row from public.activity_logs a
      where ($1::text is null or a.action = $1 or ($1 like '%.' and a.action like $1 || '%'))
        and ($2::text is null or a.entity_type = $2)
        and ($3::text is null or lower(a.summary) like $3)
        and ($4::bigint is null or a.id < $4)
      order by a.id desc limit $5`,
    [f.action ?? null, f.entityType ?? null, f.q ? `%${escapeLike(f.q.toLowerCase())}%` : null, f.beforeId ?? null, f.limit + 1],
  );
  const page = rows.slice(0, f.limit).map((r) => r.row);
  return { data: page, next_cursor: rows.length > f.limit ? String(page[page.length - 1]!.id) : null };
}

export async function listUsers(db: Queryable, role?: string) {
  const { rows } = await db.query<{ data: unknown[] }>(
    `select coalesce(jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'mobile', mobile, 'email', email,
                                                  'role', role, 'is_active', is_active) order by role, full_name), '[]'::jsonb) as data
       from public.profiles where $1::text is null or role::text = $1`,
    [role ?? null],
  );
  return rows[0]!.data;
}
