// In-process PostgreSQL (WASM) used by the integration tests and the offline demo server.
// Loads the exact same migrations + seed that Supabase runs.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { Db } from './db';

const here = dirname(fileURLToPath(import.meta.url));
export const SUPABASE_DIR = resolve(here, '../../../supabase');

export function migrationFiles(): string[] {
  const dir = join(SUPABASE_DIR, 'migrations');
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => join(dir, f));
}

export interface PgliteDbOptions {
  dataDir?: string; // omit for in-memory
  seed?: boolean;
}

export async function createPgliteDb(opts: PgliteDbOptions = {}): Promise<Db & { pglite: PGlite }> {
  const pglite = new PGlite(opts.dataDir);
  const { rows } = await pglite.query<{ ready: boolean }>(
    `select to_regclass('public.orders') is not null as ready`,
  );
  if (!rows[0]?.ready) {
    await pglite.exec(readFileSync(join(SUPABASE_DIR, 'tests/pglite_bootstrap.sql'), 'utf8'));
    for (const file of migrationFiles()) await pglite.exec(readFileSync(file, 'utf8'));
    if (opts.seed !== false) await pglite.exec(readFileSync(join(SUPABASE_DIR, 'seed.sql'), 'utf8'));
  }

  return {
    pglite,
    query: (sql, params) => pglite.query(sql, params) as never,
    transaction: (fn) => pglite.transaction((tx) => fn({ query: (sql, params) => tx.query(sql, params) as never })),
    close: () => pglite.close(),
  };
}
