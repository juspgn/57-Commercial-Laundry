// REST client for the 57 Commercial Laundry API.
// - Adds the bearer token, a request id and (for writes) an Idempotency-Key.
// - Times out slow requests and retries network blips / 5xx / 429 with exponential backoff.
//   Writes are retried with the SAME Idempotency-Key, so the server runs them at most once
//   and replays the stored response (no double orders or double payments on flaky data).
// - Turns error bodies { error: { code, message, fields } } into ApiError.
import { isRetryableStatus, type Page } from '@labahub/shared';
import { config } from '../config';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** true when the phone could not reach the server at all */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

export const toApiError = (e: unknown): ApiError =>
  e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', e instanceof Error ? e.message : 'Something went wrong');

type Query = Record<string, string | number | boolean | null | undefined>;
interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Query;
  /** Reuse one key per user action (see useIdempotentKey) so a manual retry is also safe. */
  idempotencyKey?: string;
  /** Automatic retries for transient failures. Default 2. */
  retries?: number;
}

let tokenGetter: () => Promise<string | null> = async () => null;
let unauthorizedHandler: ((sentToken: string | null) => void) | null = null;

/**
 * Wired once by AuthProvider: where to get the current access token and what to do on 401.
 * The handler receives the token the rejected request carried, so a 401 for a request sent
 * without a token, or with one that has since been replaced, does not end the session.
 */
export function configureApi(opts: { getToken: () => Promise<string | null>; onUnauthorized: (sentToken: string | null) => void }) {
  tokenGetter = opts.getToken;
  unauthorizedHandler = opts.onUnauthorized;
}

export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** 400 ms, 800 ms, 1.6 s … capped at 5 s, with jitter so many phones do not retry in lockstep. */
const backoffMs = (attempt: number) => Math.min(5000, 400 * 2 ** attempt) * (0.6 + Math.random() * 0.4);

function buildUrl(path: string, query?: Query): string {
  const qs = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `${config.apiUrl}${path}${qs ? `?${qs}` : ''}`;
}

interface RawResult<T> {
  data: T;
  next_cursor?: string | null;
  replayed: boolean;
}

async function send<T>(path: string, opts: RequestOptions): Promise<RawResult<T>> {
  const method = opts.method ?? 'GET';
  const isWrite = method !== 'GET';
  const idempotencyKey = isWrite ? (opts.idempotencyKey ?? newId()) : undefined;
  const requestId = newId();
  const maxRetries = opts.retries ?? 2;

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs);
    let res: Response;
    let sentToken: string | null = null;
    try {
      const token = (sentToken = await tokenGetter());
      const headers: Record<string, string> = { Accept: 'application/json', 'X-Request-Id': requestId };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      res = await fetch(buildUrl(path, opts.query), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: controller.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      const timedOut = (e as { name?: string })?.name === 'AbortError';
      if (attempt < maxRetries) {
        await sleep(backoffMs(attempt));
        continue;
      }
      throw timedOut
        ? new ApiError(0, 'TIMEOUT', 'The server took too long to answer. Check your connection and try again.')
        : new ApiError(0, 'NETWORK_ERROR', 'Cannot reach 57 Commercial Laundry. Check your mobile data or Wi-Fi and try again.');
    }
    clearTimeout(timer);

    if (res.status === 204) return { data: undefined as T, replayed: false };
    const body = (await res.json().catch(() => null)) as
      | { data?: T; next_cursor?: string | null; error?: { code?: string; message?: string; fields?: Record<string, string>; request_id?: string } }
      | null;

    if (res.ok) {
      return { data: body?.data as T, next_cursor: body?.next_cursor ?? null, replayed: res.headers.get('Idempotent-Replayed') === 'true' };
    }

    const code = body?.error?.code ?? 'HTTP_' + res.status;
    const inProgress = code === 'IDEMPOTENCY_IN_PROGRESS';
    if ((isRetryableStatus(res.status) || inProgress) && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : backoffMs(attempt));
      continue;
    }
    if (res.status === 401 && unauthorizedHandler && !path.startsWith('/auth/')) unauthorizedHandler(sentToken);
    throw new ApiError(
      res.status,
      code,
      body?.error?.message ?? `Request failed (${res.status}). Please try again.`,
      body?.error?.fields ?? {},
      body?.error?.request_id ?? res.headers.get('X-Request-Id') ?? undefined,
    );
  }
}

export const api = {
  get: async <T>(path: string, query?: Query) => (await send<T>(path, { query })).data,
  page: async <T>(path: string, query?: Query): Promise<Page<T>> => {
    const r = await send<T[]>(path, { query });
    return { data: r.data ?? [], next_cursor: r.next_cursor ?? null };
  },
  post: async <T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) =>
    (await send<T>(path, { ...opts, method: 'POST', body: body ?? {} })).data,
  patch: async <T>(path: string, body: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) =>
    (await send<T>(path, { ...opts, method: 'PATCH', body })).data,
  del: async <T = void>(path: string, opts: Omit<RequestOptions, 'method' | 'body'> = {}) =>
    (await send<T>(path, { ...opts, method: 'DELETE' })).data,
};
