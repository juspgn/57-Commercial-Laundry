#!/usr/bin/env node
// Applies supabase/migrations/*.sql (in file-name order) to the database in DATABASE_URL,
// one transaction per file, and records each one in supabase_migrations.schema_migrations
// (the same history table the Supabase CLI uses, so `supabase db push` agrees afterwards).
//
//   npm run db:migrate                      show pending migrations, ask, then apply them
//   npm run db:migrate -- --status          only list applied / pending
//   npm run db:migrate -- --yes             apply without asking
//   npm run db:make-admin -- you@shop.ph    make an existing account the first Admin
//
// DATABASE_URL comes from the environment or backend/.env (see backend/.env.example).
// The demo seed (supabase/seed.sql) is never applied here: it has a published password.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', '..', 'supabase', 'migrations');
const envFile = join(here, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const adminIdx = args.indexOf('--make-admin');

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error('DATABASE_URL is not set. Put it in backend/.env (Supabase > Connect > Session pooler).');
  process.exit(1);
}
const target = (() => {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`;
  } catch {
    return '(unparseable DATABASE_URL)';
  }
})();
const local = /localhost|127\.0\.0\.1/.test(url);
const client = new pg.Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false } });

async function confirm(question) {
  if (has('--yes') || !process.stdin.isTTY) return has('--yes');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} (y/N) `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function makeAdmin(email) {
  const { rows } = await client.query(
    `select p.id, p.full_name, p.role from public.profiles p join auth.users u on u.id = p.id where lower(u.email) = lower($1)`,
    [email],
  );
  const p = rows[0];
  if (!p) throw new Error(`No 57 Commercial Laundry account with the email ${email}. Sign up in the app first.`);
  if (p.role === 'Admin') {
    console.log(`${p.full_name} is already an Admin.`);
    return;
  }
  await client.query('begin');
  await client.query(`update public.profiles set role = 'Admin' where id = $1`, [p.id]);
  await client.query(
    `insert into public.activity_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, details)
     values (null, 'Setup script', null, 'user.role_changed', 'profile', $1, $2, $3)`,
    [p.id, `Setup script made ${p.full_name} an Admin (was ${p.role})`, JSON.stringify({ from: p.role, to: 'Admin', via: 'db-migrate --make-admin' })],
  );
  await client.query('commit');
  console.log(`${p.full_name} is now an Admin. Manage everyone else in the app: More > Users & roles.`);
}

async function migrate() {
  const files = readdirSync(migrationsDir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  await client.query('create schema if not exists supabase_migrations');
  await client.query('create table if not exists supabase_migrations.schema_migrations (version text primary key)');
  await client.query('alter table supabase_migrations.schema_migrations add column if not exists statements text[]');
  await client.query('alter table supabase_migrations.schema_migrations add column if not exists name text');
  const { rows } = await client.query('select version from supabase_migrations.schema_migrations');
  const applied = new Set(rows.map((r) => r.version));

  console.log(`Database: ${target}`);
  const pending = [];
  for (const f of files) {
    const [version] = f.split('_');
    const done = applied.has(version);
    if (!done) pending.push(f);
    console.log(`  ${done ? 'applied ' : 'PENDING '} ${f}`);
  }
  if (has('--status')) return;
  if (pending.length === 0) {
    console.log('Up to date: nothing to apply.');
    return;
  }
  if (!(await confirm(`Apply ${pending.length} migration(s) to ${target}?`))) {
    console.log('Nothing applied.');
    return;
  }
  for (const f of pending) {
    const [version, ...rest] = f.replace(/\.sql$/, '').split('_');
    const sql = readFileSync(join(migrationsDir, f), 'utf8');
    process.stdout.write(`  applying ${f} … `);
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)', [version, rest.join('_')]);
      await client.query('commit');
      console.log('ok');
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      console.log('FAILED');
      throw new Error(`${f}: ${err.message}${err.position ? ` (at character ${err.position})` : ''}`);
    }
  }
  console.log('Done. The database now has the 57 Commercial Laundry schema, price list, promo codes, machines and supply items.');
}

try {
  await client.connect();
  if (adminIdx >= 0) {
    const email = args[adminIdx + 1];
    if (!email || email.startsWith('--')) throw new Error('Usage: npm run db:make-admin -- you@shop.ph');
    await makeAdmin(email);
  } else {
    await migrate();
  }
} catch (err) {
  console.error(`\n✖ ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
