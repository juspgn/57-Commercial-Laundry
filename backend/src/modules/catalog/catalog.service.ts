import type { Promo, Service, ShopSettings } from '@labahub/shared';
import type { Queryable } from '../../db/db';

export async function getSettings(db: Queryable): Promise<ShopSettings> {
  const { rows } = await db.query<{ data: ShopSettings }>(
    `select to_jsonb(s) - 'id' - 'updated_at' as data from public.shop_settings s where s.id`,
  );
  return rows[0]!.data;
}

export async function listServices(db: Queryable, includeInactive: boolean): Promise<Service[]> {
  const { rows } = await db.query<{ data: Service[] }>(
    `select coalesce(jsonb_agg(to_jsonb(s) order by s.kind, s.sort_order, s.name), '[]'::jsonb) as data
       from public.services s where s.is_active or $1::boolean`,
    [includeInactive],
  );
  return rows[0]!.data;
}

export async function listPromos(db: Queryable, includeInactive: boolean): Promise<Promo[]> {
  const { rows } = await db.query<{ data: Promo[] }>(
    `select coalesce(jsonb_agg(to_jsonb(p) order by p.is_active desc, p.created_at desc), '[]'::jsonb) as data
       from public.promo_codes p where p.is_active or $1::boolean`,
    [includeInactive],
  );
  return rows[0]!.data;
}
