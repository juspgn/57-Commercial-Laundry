import type { Address, LoyaltyEntry, Me, NotificationItem } from '@labahub/shared';
import type { Db, Queryable } from '../../db/db';
import { AppError } from '../../errors';

export async function getMe(db: Queryable, userId: string): Promise<Me> {
  const { rows } = await db.query<{ data: Me }>(
    `select jsonb_build_object('id', p.id, 'full_name', p.full_name, 'mobile', p.mobile, 'email', p.email,
              'role', p.role, 'is_active', p.is_active, 'points_balance', public.points_balance(p.id),
              'addresses', coalesce((select jsonb_agg(to_jsonb(a) - 'profile_id' order by a.is_default desc, a.created_at)
                                     from public.addresses a where a.profile_id = p.id), '[]'::jsonb)) as data
       from public.profiles p where p.id = $1`,
    [userId],
  );
  return rows[0]!.data;
}

type AddressInput = Omit<Address, 'id' | 'is_default' | 'landmark' | 'label'> & {
  label?: string; landmark?: string | null; is_default?: boolean;
};

/** Address writes run in one transaction so there is always at most one default address. */
export async function saveAddress(db: Db, userId: string, input: AddressInput, id?: string): Promise<Address> {
  return db.transaction(async (tx) => {
    const { rows: countRows } = await tx.query<{ n: number }>(
      'select count(*)::int as n from public.addresses where profile_id = $1', [userId]);
    if (!id && (countRows[0]?.n ?? 0) >= 10) throw new AppError('VALIDATION_ERROR', 'You can save up to 10 addresses');
    const makeDefault = input.is_default === true || countRows[0]?.n === 0;
    if (makeDefault) {
      await tx.query('update public.addresses set is_default = false where profile_id = $1 and is_default', [userId]);
    }
    const { rows } = id
      ? await tx.query<{ data: Address }>(
        `update public.addresses set label = coalesce($3, label), house_street = $4, barangay = $5, city = $6,
                landmark = $7, is_default = is_default or $8
          where id = $2 and profile_id = $1 returning to_jsonb(addresses) - 'profile_id' as data`,
        [userId, id, input.label ?? null, input.house_street, input.barangay, input.city, input.landmark ?? null, makeDefault])
      : await tx.query<{ data: Address }>(
        `insert into public.addresses (profile_id, label, house_street, barangay, city, landmark, is_default)
         values ($1, coalesce($2, 'Home'), $3, $4, $5, $6, $7) returning to_jsonb(addresses) - 'profile_id' as data`,
        [userId, input.label ?? null, input.house_street, input.barangay, input.city, input.landmark ?? null, makeDefault]);
    if (!rows[0]) throw new AppError('ADDRESS_NOT_FOUND', 'Address not found');
    return rows[0].data;
  });
}

export async function deleteAddress(db: Queryable, userId: string, id: string): Promise<void> {
  const { rows } = await db.query('delete from public.addresses where id = $1 and profile_id = $2 returning id', [id, userId]);
  if (!rows[0]) throw new AppError('ADDRESS_NOT_FOUND', 'Address not found');
}

export async function getPoints(db: Queryable, userId: string): Promise<{ balance: number; entries: LoyaltyEntry[] }> {
  const { rows } = await db.query<{ data: { balance: number; entries: LoyaltyEntry[] } }>(
    `select jsonb_build_object('balance', public.points_balance($1),
              'entries', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'order_id', l.order_id, 'kind', l.kind,
                                          'points', l.points, 'note', l.note, 'created_at', l.created_at) order by l.created_at desc)
                                   from (select * from public.loyalty_ledger where profile_id = $1 order by created_at desc limit 50) l),
                                  '[]'::jsonb)) as data`,
    [userId],
  );
  return rows[0]!.data;
}

export async function listNotifications(db: Queryable, userId: string): Promise<{ unread: number; items: NotificationItem[] }> {
  const { rows } = await db.query<{ data: { unread: number; items: NotificationItem[] } }>(
    `select jsonb_build_object(
        'unread', (select count(*) from public.notifications where profile_id = $1 and read_at is null),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'order_id', n.order_id, 'title', n.title,
                                  'body', n.body, 'read_at', n.read_at, 'created_at', n.created_at) order by n.created_at desc)
                           from (select * from public.notifications where profile_id = $1 order by created_at desc limit 50) n),
                          '[]'::jsonb)) as data`,
    [userId],
  );
  return rows[0]!.data;
}

export async function markNotificationsRead(db: Queryable, userId: string, ids: string[] | 'all'): Promise<number> {
  const { rows } = await db.query(
    `update public.notifications set read_at = now()
      where profile_id = $1 and read_at is null and ($2::uuid[] is null or id = any ($2::uuid[])) returning id`,
    [userId, ids === 'all' ? null : ids],
  );
  return rows.length;
}

export async function registerDevice(db: Queryable, userId: string, token: string, platform: string): Promise<void> {
  await db.query(
    `insert into public.device_tokens (profile_id, token, platform) values ($1, $2, $3)
     on conflict (token) do update set profile_id = excluded.profile_id, platform = excluded.platform, last_seen = now()`,
    [userId, token, platform],
  );
}

export async function unregisterDevice(db: Queryable, userId: string, token: string): Promise<void> {
  await db.query('delete from public.device_tokens where profile_id = $1 and token = $2', [userId, token]);
}
