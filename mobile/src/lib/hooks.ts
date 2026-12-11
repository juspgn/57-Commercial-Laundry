// Small data hooks: load-on-focus queries with pull-to-refresh, polling while a screen is
// visible, and stable Idempotency-Keys per user action.
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, newId, toApiError } from './api';

export interface QueryState<T> {
  data: T | undefined;
  error: ApiError | null;
  /** first load (no data yet): show a skeleton/spinner */
  loading: boolean;
  /** pull-to-refresh in progress */
  refreshing: boolean;
  reload: (opts?: { silent?: boolean }) => Promise<void>;
  setData: (updater: (prev: T | undefined) => T | undefined) => void;
}

/**
 * Loads data when the screen gains focus and again every `pollMs` while it stays focused
 * (Supabase Realtime triggers `reload` too when configured). Stale responses are ignored.
 */
export function useQuery<T>(fetcher: () => Promise<T>, deps: readonly unknown[] = [], opts: { pollMs?: number; enabled?: boolean } = {}): QueryState<T> {
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(opts.enabled !== false);
  const [refreshing, setRefreshing] = useState(false);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);
  const hasData = useRef(false);
  const enabled = opts.enabled !== false;

  const reload = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!enabled) return;
    const mine = ++seq.current;
    if (!silent) {
      if (hasData.current) setRefreshing(true);
      else setLoading(true);
    }
    try {
      const result = await fetcherRef.current();
      if (mine !== seq.current) return;
      hasData.current = true;
      setDataState(result);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(toApiError(e));
    } finally {
      if (mine === seq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);

  // Load on mount, and again whenever the inputs change (search text, filters). Results replace
  // the old list in place, so typing in a search box does not flash a full-screen spinner.
  useEffect(() => {
    void reload({ silent: hasData.current });
  }, [reload]);

  // Refresh silently when the user comes back to the screen, then poll while it is visible.
  useFocusEffect(
    useCallback(() => {
      if (hasData.current) void reload({ silent: true });
      if (!opts.pollMs) return undefined;
      const timer = setInterval(() => void reload({ silent: true }), opts.pollMs);
      return () => clearInterval(timer);
    }, [reload, opts.pollMs]),
  );

  const setData = useCallback((updater: (prev: T | undefined) => T | undefined) => setDataState(updater), []);
  return { data, error, loading, refreshing, reload, setData };
}

/**
 * One Idempotency-Key per logical action: the same payload re-submitted after a timeout reuses
 * the key (the server replays the first result); a changed payload gets a fresh key.
 */
export function useIdempotentKey() {
  const current = useRef<{ key: string; payload: string } | null>(null);
  const keyFor = useCallback((payload: unknown) => {
    const serialized = JSON.stringify(payload);
    if (!current.current || current.current.payload !== serialized) current.current = { key: newId(), payload: serialized };
    return current.current.key;
  }, []);
  const reset = useCallback(() => {
    current.current = null;
  }, []);
  return { keyFor, reset };
}

/** Runs an async action with a busy flag and captured error (for buttons and forms). */
export function useAction<A extends unknown[], R>(action: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const actionRef = useRef(action);
  actionRef.current = action;
  const busyRef = useRef(false);
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    if (busyRef.current) return undefined; // ignore double taps
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      return await actionRef.current(...args);
    } catch (e) {
      setError(toApiError(e));
      return undefined;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);
  return { run, busy, error, setError };
}
