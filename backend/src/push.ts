// Push notifications: every status change already writes a row to `notifications` (in-app inbox)
// inside the same transaction. This worker claims undelivered rows and sends them through the
// Expo Push API (which forwards to FCM on Android and APNs on iOS). No SMS gateway needed.
import type { Logger } from 'pino';
import type { Db } from './db/db';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

interface Claimed {
  id: string;
  title: string;
  body: string;
  order_id: string | null;
  tokens: string[];
}

interface ExpoTicket {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

export async function sendPendingPushes(
  db: Db, logger: Logger, opts: { accessToken?: string; fetchImpl?: typeof fetch } = {},
): Promise<number> {
  // Claim up to 100 rows atomically (SKIP LOCKED → safe with several API instances)
  const { rows } = await db.query<Claimed>(
    `with claimed as (
       update public.notifications set pushed_at = now()
        where id in (select id from public.notifications
                      where pushed_at is null and created_at > now() - interval '1 day'
                      order by created_at limit 100 for update skip locked)
        returning id, profile_id, title, body, order_id)
     select c.id, c.title, c.body, c.order_id,
            coalesce((select array_agg(d.token) from public.device_tokens d where d.profile_id = c.profile_id), '{}') as tokens
       from claimed c`,
  );
  const messages = rows.flatMap((n) => n.tokens.map((to) => ({
    to, title: n.title, body: n.body, sound: 'default', data: { orderId: n.order_id, notificationId: n.id },
  })));
  if (messages.length === 0) return 0;

  const doFetch = opts.fetchImpl ?? fetch;
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const res = await doFetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(opts.accessToken ? { Authorization: `Bearer ${opts.accessToken}` } : {}),
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, 'Expo push request failed; notifications stay in the in-app inbox');
      continue;
    }
    const { data } = (await res.json()) as { data: ExpoTicket[] };
    const dead = chunk.filter((_, idx) => data[idx]?.details?.error === 'DeviceNotRegistered').map((m) => m.to);
    if (dead.length) await db.query('delete from public.device_tokens where token = any ($1::text[])', [dead]);
  }
  logger.info({ count: messages.length }, 'push notifications sent');
  return messages.length;
}

export function startPushWorker(db: Db, logger: Logger, accessToken?: string, everyMs = 15_000): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendPendingPushes(db, logger, { accessToken })
      .catch((err) => logger.error({ err }, 'push worker failed'))
      .finally(() => { running = false; });
  }, everyMs);
  return () => clearInterval(timer);
}
