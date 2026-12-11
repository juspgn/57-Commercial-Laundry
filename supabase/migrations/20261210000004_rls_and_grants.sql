-- =============================================================================
-- 57 Commercial Laundry · Migration 4 · Row-Level Security, grants, realtime
-- Security model
--   • Mobile app → Supabase directly: sign-in, READS of rows the user may see (RLS),
--     realtime on own orders/notifications, a few owner-only writes (addresses,
--     notification read receipts, device tokens).
--   • Mobile app → Express API → RPCs: EVERY business write. RPCs are executable by
--     service_role only, so a stolen anon/user key cannot call them directly.
-- =============================================================================

-- ---------- RLS helper functions (SECURITY DEFINER avoids recursive RLS on profiles)
create or replace function public.current_app_role()
returns public.app_role language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and is_active
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(current_app_role() in ('Staff', 'Admin'), false)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(current_app_role() = 'Admin', false)
$$;

-- ---------- Enable RLS everywhere ------------------------------------------------
alter table public.shop_settings        enable row level security;
alter table public.profiles             enable row level security;
alter table public.addresses            enable row level security;
alter table public.services             enable row level security;
alter table public.promo_codes          enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.payments             enable row level security;
alter table public.machines             enable row level security;
alter table public.supplies             enable row level security;
alter table public.supply_transactions  enable row level security;
alter table public.loyalty_ledger       enable row level security;
alter table public.feedback             enable row level security;
alter table public.notifications        enable row level security;
alter table public.device_tokens        enable row level security;
alter table public.activity_logs        enable row level security;
alter table public.idempotency_keys     enable row level security;   -- no policies: API only

-- ---------- Policies (wrapping auth.uid() in a sub-select caches it per statement)
create policy settings_read on public.shop_settings for select to anon, authenticated using (true);

create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));

create policy addresses_owner_read on public.addresses for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_staff()));
create policy addresses_owner_insert on public.addresses for insert to authenticated
  with check (profile_id = (select auth.uid()));
create policy addresses_owner_update on public.addresses for update to authenticated
  using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));
create policy addresses_owner_delete on public.addresses for delete to authenticated
  using (profile_id = (select auth.uid()));

-- Separate policies: anon must not evaluate is_staff() (it has no EXECUTE on it)
create policy services_read_public on public.services for select to anon
  using (is_active);
create policy services_read_signed_in on public.services for select to authenticated
  using (is_active or (select public.is_staff()));

-- Customers validate codes through the API quote; they cannot list all promo codes
create policy promos_staff_read on public.promo_codes for select to authenticated
  using ((select public.is_staff()));

create policy orders_read on public.orders for select to authenticated
  using (customer_id = (select auth.uid()) or (select public.is_staff()));

create policy order_items_read on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id
                 and (o.customer_id = (select auth.uid()) or (select public.is_staff()))));

create policy payments_read on public.payments for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id
                 and (o.customer_id = (select auth.uid()) or (select public.is_staff()))));

create policy machines_staff_read on public.machines for select to authenticated
  using ((select public.is_staff()));

create policy supplies_staff_read on public.supplies for select to authenticated
  using ((select public.is_staff()));

create policy supply_txn_staff_read on public.supply_transactions for select to authenticated
  using ((select public.is_staff()));

create policy loyalty_read on public.loyalty_ledger for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_staff()));

create policy feedback_read on public.feedback for select to authenticated
  using (customer_id = (select auth.uid()) or (select public.is_staff()));

create policy notifications_owner_read on public.notifications for select to authenticated
  using (profile_id = (select auth.uid()));
create policy notifications_owner_mark_read on public.notifications for update to authenticated
  using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));

create policy device_tokens_owner_read on public.device_tokens for select to authenticated
  using (profile_id = (select auth.uid()));
create policy device_tokens_owner_insert on public.device_tokens for insert to authenticated
  with check (profile_id = (select auth.uid()));
create policy device_tokens_owner_delete on public.device_tokens for delete to authenticated
  using (profile_id = (select auth.uid()));

create policy activity_logs_admin_read on public.activity_logs for select to authenticated
  using ((select public.is_admin()));

-- ---------- Table privileges (belt and braces on top of RLS) --------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.shop_settings, public.services to anon;
grant select on public.shop_settings, public.profiles, public.addresses, public.services, public.promo_codes,
                public.orders, public.order_items, public.payments, public.machines, public.supplies,
                public.supply_transactions, public.loyalty_ledger, public.feedback, public.notifications,
                public.device_tokens, public.activity_logs,
                public.customer_points, public.admin_customer_directory, public.admin_feedback_list
  to authenticated;
grant insert, update, delete on public.addresses to authenticated;
grant update (read_at) on public.notifications to authenticated;          -- mark as read, nothing else
grant insert (profile_id, token, platform), delete on public.device_tokens to authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- ---------- Function privileges: RPCs are service_role-only --------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
-- RLS policies evaluate these as the querying user
grant execute on function public.current_app_role(), public.is_staff(), public.is_admin() to authenticated;

alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public grant execute on functions to service_role;

-- ---------- Realtime: customers watch their own orders/notifications, staff the board
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders, public.notifications, public.machines;
  end if;
end $$;
