-- =============================================================================
-- Test-only bootstrap: minimal stand-ins for objects that Supabase manages, so the
-- real migrations + seed run unchanged on plain PostgreSQL or PGlite (in-process).
-- NEVER run this against a Supabase project (it already has these objects).
-- =============================================================================
create schema if not exists auth;
create schema if not exists extensions;

create table if not exists auth.users (
  id                      uuid primary key,
  instance_id             uuid,
  aud                     text,
  role                    text,
  email                   text unique,
  encrypted_password      text,
  email_confirmed_at      timestamptz,
  raw_app_meta_data       jsonb default '{}'::jsonb,
  raw_user_meta_data      jsonb default '{}'::jsonb,
  confirmation_token      text,
  recovery_token          text,
  email_change_token_new  text,
  email_change            text,
  created_at              timestamptz default now(),
  updated_at              timestamptz default now()
);

create table if not exists auth.identities (
  id               uuid primary key,
  user_id          uuid not null references auth.users (id) on delete cascade,
  provider_id      text not null,
  provider         text not null,
  identity_data    jsonb not null,
  last_sign_in_at  timestamptz,
  created_at       timestamptz default now(),
  updated_at       timestamptz default now()
);

-- auth.uid() reads the JWT "sub" claim exactly like Supabase does
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

-- Password hashing stubs (Supabase provides pgcrypto in the "extensions" schema)
create or replace function extensions.gen_salt(text) returns text language sql as $$ select 'test-salt' $$;
create or replace function extensions.crypt(text, text) returns text language sql as $$ select 'test-hash:' || md5($1) $$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon')          then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role')  then create role service_role nologin bypassrls; end if;
end $$;

-- Same access Supabase gives its API roles to the auth helpers used inside RLS policies
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
