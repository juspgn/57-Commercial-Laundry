import type { Machine, Supply } from '@labahub/shared';
import type { Queryable } from '../../db/db';

export async function listMachines(db: Queryable): Promise<Machine[]> {
  const { rows } = await db.query<{ data: Machine[] }>(
    `select coalesce(jsonb_agg(to_jsonb(m) || jsonb_build_object('claim_code', o.claim_code)
                               order by m.type desc, m.code), '[]'::jsonb) as data
       from public.machines m left join public.orders o on o.id = m.current_order_id`,
  );
  return rows[0]!.data;
}

export async function listSupplies(db: Queryable): Promise<Supply[]> {
  const { rows } = await db.query<{ data: Supply[] }>(
    `select coalesce(jsonb_agg(to_jsonb(s) order by s.is_low_stock desc, s.name), '[]'::jsonb) as data
       from public.supplies s where s.is_active`,
  );
  return rows[0]!.data;
}

export async function supplyHistory(db: Queryable, supplyId: string, limit = 50) {
  const { rows } = await db.query<{ data: unknown[] }>(
    `select coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb) as data from (
       select t.id, t.kind, t.qty_change, t.stock_after, t.shortfall, t.note, t.created_at,
              o.claim_code, p.full_name as actor_name
         from public.supply_transactions t
         left join public.orders o on o.id = t.order_id
         left join public.profiles p on p.id = t.actor_id
        where t.supply_id = $1 order by t.id desc limit $2) x`,
    [supplyId, limit],
  );
  return rows[0]!.data;
}
