// Request helpers shared by every controller: validation, RPC calls, idempotent mutations,
// pagination and the JSON error handler.
import { createHash } from 'node:crypto';
import type { ErrorRequestHandler, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { issuesToFieldErrors } from '@labahub/shared';
import type { Logger } from 'pino';
import type { Db, Queryable } from './db/db';
import { AppError, fromDbError, isTransientPgError } from './errors';

/** Parses + coerces input with a shared zod schema; 422 with per-field messages on failure. */
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const fields = issuesToFieldErrors(result.error.issues);
    const first = Object.values(fields)[0] ?? 'Invalid input';
    throw new AppError('VALIDATION_ERROR', first, fields);
  }
  return result.data;
}

export const uuidParam = (req: Request, name = 'id'): string => {
  const v = req.params[name];
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    throw new AppError('NOT_FOUND', 'Not found');
  }
  return v;
};

/** Whitelisted database RPCs (all service_role-only, all transactional, all audited). */
export type RpcName =
  | 'quote_order' | 'create_order' | 'record_weight' | 'advance_order_status' | 'cancel_order'
  | 'record_payment' | 'review_payment' | 'set_machine_status' | 'restock_supply' | 'save_supply'
  | 'remove_supply' | 'save_service' | 'remove_service' | 'create_promo' | 'remove_promo'
  | 'submit_feedback' | 'update_profile' | 'set_user_role' | 'dashboard_summary';

export async function rpc<T>(q: Queryable, fn: RpcName, args: unknown[]): Promise<T> {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
  const params = args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a));
  const { rows } = await q.query<{ result: T }>(`select public.${fn}(${placeholders}) as result`, params);
  return rows[0]!.result;
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts || !isTransientPgError(err)) throw err;
      await new Promise((r) => setTimeout(r, 50 * i));
    }
  }
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

/**
 * Runs a write in ONE database transaction together with its idempotency record, so a
 * retried request (same Idempotency-Key) replays the stored response instead of creating
 * a second order/payment. A concurrent duplicate blocks on the key's unique index until
 * the first commits, then replays — exactly-once without an "in progress" state.
 */
export async function mutate<T>(
  db: Db, req: Request, res: Response, status: number, fn: (tx: Queryable) => Promise<T>,
): Promise<void> {
  const key = req.header('idempotency-key');
  const user = req.user;
  if (!key || !user) {
    const data = await withRetry(() => db.transaction(fn));
    res.status(status).json({ data });
    return;
  }
  if (!IDEMPOTENCY_KEY_RE.test(key)) {
    throw new AppError('VALIDATION_ERROR', 'Idempotency-Key must be 8–100 letters, digits, - or _');
  }
  const hash = createHash('sha256').update(`${req.method} ${req.originalUrl}\n${JSON.stringify(req.body ?? {})}`).digest('hex');

  const outcome = await withRetry(() => db.transaction(async (tx) => {
    const inserted = await tx.query(
      `insert into public.idempotency_keys (actor_id, key, method, path, request_hash)
       values ($1, $2, $3, $4, $5) on conflict do nothing returning key`,
      [user.id, key, req.method, req.originalUrl, hash],
    );
    if (inserted.rows.length === 0) {
      const { rows } = await tx.query<{ request_hash: string; status_code: number; response: unknown }>(
        'select request_hash, status_code, response from public.idempotency_keys where actor_id = $1 and key = $2',
        [user.id, key],
      );
      const prior = rows[0]!;
      if (prior.request_hash !== hash) {
        throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
      }
      return { replayed: true, status: prior.status_code, body: prior.response };
    }
    const body = { data: await fn(tx) };
    await tx.query(
      'update public.idempotency_keys set status_code = $3, response = $4 where actor_id = $1 and key = $2',
      [user.id, key, status, JSON.stringify(body)],
    );
    return { replayed: false, status, body };
  }));

  if (outcome.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(outcome.status).json(outcome.body);
}

/** Keyset pagination cursor: base64url("<created_at>|<id>") */
export const encodeCursor = (createdAt: string, id: string | number): string =>
  Buffer.from(`${createdAt}|${id}`).toString('base64url');

export function decodeCursor(cursor: unknown): { createdAt: string; id: string } | null {
  if (typeof cursor !== 'string' || !cursor) return null;
  const [createdAt, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!createdAt || !id || Number.isNaN(Date.parse(createdAt))) throw new AppError('VALIDATION_ERROR', 'Invalid cursor');
  return { createdAt, id };
}

export const clampLimit = (value: unknown, fallback = 30, max = 100): number => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    const requestId = typeof req.id === 'string' ? req.id : undefined;
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Malformed JSON body', request_id: requestId } });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'BAD_REQUEST', message: 'Request body is too large', request_id: requestId } });
      return;
    }
    const appErr = fromDbError(err);
    if (appErr) {
      if (appErr.status >= 500) logger.error({ err, requestId }, appErr.message);
      res.status(appErr.status).json({
        error: { code: appErr.code, message: appErr.message, fields: appErr.fields, request_id: requestId },
      });
      return;
    }
    logger.error({ err, requestId }, 'Unhandled error');
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.', request_id: requestId },
    });
  };
}
