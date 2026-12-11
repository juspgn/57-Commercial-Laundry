-- =============================================================================
-- 57 Commercial Laundry · Migration 1 of 3 · Core schema (types, tables, constraints, indexes)
-- Target: Supabase (PostgreSQL 15+). Money = NUMERIC(10,2) pesos. Time = TIMESTAMPTZ.
-- Business-rule functions/RPCs live in migration 2; RLS + grants in migration 3.
-- =============================================================================

-- ---------- Domain types -----------------------------------------------------
create type public.app_role         as enum ('Customer', 'Staff', 'Admin');
create type public.order_status     as enum ('Booked', 'Received', 'Washing', 'Drying', 'Folding',
                                             'Ready for Pickup', 'Out for Delivery', 'Completed', 'Cancelled');
create type public.fulfillment_type as enum ('Walk-in', 'Pickup & Delivery', 'Delivery Only');
create type public.payment_method   as enum ('Cash', 'GCash', 'Maya');
create type public.payment_kind     as enum ('Payment', 'Refund');
create type public.payment_state    as enum ('Pending', 'Verified', 'Rejected');
create type public.machine_type     as enum ('Washer', 'Dryer');
create type public.machine_status   as enum ('Available', 'In Use', 'Maintenance');
create type public.service_unit     as enum ('kg', 'pc', 'pair', 'order');
create type public.service_kind     as enum ('service', 'addon');
create type public.promo_kind       as enum ('percent', 'fixed');
create type public.supply_txn_kind  as enum ('initial', 'restock', 'deduction', 'adjustment', 'removal');
create type public.loyalty_kind     as enum ('earn', 'redeem', 'reversal', 'adjustment');

-- ---------- Generic helpers --------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Claim codes: LND-0101 … LND-9999, then LND-10000 (never truncated).
create sequence public.claim_code_seq start with 101;

create or replace function public.next_claim_code()
returns text language sql volatile as $$
  select 'LND-' || lpad(n::text, greatest(4, length(n::text)), '0')
  from (select nextval('public.claim_code_seq') as n) s
$$;

-- ---------- Shop settings (single row) ---------------------------------------
create table public.shop_settings (
  id                   boolean primary key default true check (id),
  shop_name            text          not null default '57 Commercial Laundry',
  fee_walk_in          numeric(10,2) not null default 0  check (fee_walk_in >= 0),
  fee_pickup_delivery  numeric(10,2) not null default 50 check (fee_pickup_delivery >= 0),
  fee_delivery_only    numeric(10,2) not null default 30 check (fee_delivery_only >= 0),
  kg_per_load          numeric(6,2)  not null default 7  check (kg_per_load > 0),
  peso_per_point       numeric(10,2) not null default 50 check (peso_per_point > 0),
  redeem_block_points  integer       not null default 100 check (redeem_block_points > 0),
  redeem_block_value   numeric(10,2) not null default 50 check (redeem_block_value > 0),
  timezone             text          not null default 'Asia/Manila',
  time_slots           text[]        not null default array['8–10 AM','10 AM–12 NN','1–3 PM','3–5 PM'],
  updated_at           timestamptz   not null default now()
);
insert into public.shop_settings default values;

-- ---------- People -----------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null check (char_length(btrim(full_name)) between 2 and 100),
  mobile      text check (mobile ~ '^09[0-9]{9}$'),
  email       text,
  role        public.app_role not null default 'Customer',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index profiles_mobile_key on public.profiles (mobile) where mobile is not null;
create index profiles_role_idx on public.profiles (role);
create index profiles_name_trgm_idx on public.profiles (lower(full_name));
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

create table public.addresses (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references public.profiles (id) on delete cascade,
  label         text not null default 'Home' check (char_length(label) <= 30),
  house_street  text not null check (char_length(btrim(house_street)) between 3 and 120),
  barangay      text not null check (char_length(btrim(barangay)) between 2 and 80),
  city          text not null check (char_length(btrim(city)) between 2 and 80),
  landmark      text check (landmark is null or char_length(landmark) <= 120),
  is_default    boolean not null default false,
  created_at    timestamptz not null default now()
);
create index addresses_profile_idx on public.addresses (profile_id);
create unique index addresses_one_default_key on public.addresses (profile_id) where is_default;

-- ---------- Catalog ----------------------------------------------------------
create table public.services (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 2 and 60),
  kind         public.service_kind not null default 'service',
  unit         public.service_unit not null,
  price        numeric(10,2) not null check (price > 0),
  min_qty      numeric(8,2)  not null default 1 check (min_qty >= 0),
  description  text,
  sort_order   integer not null default 0,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- add-ons are flat "per order" charges; services are priced per kg / pc / pair
  constraint services_addon_unit_chk check ((kind = 'addon') = (unit = 'order'))
);
-- "No duplicate service names" (case/space-insensitive, among active rows)
create unique index services_name_active_key on public.services (lower(btrim(name))) where is_active;
create trigger services_touch before update on public.services
  for each row execute function public.touch_updated_at();

create table public.promo_codes (
  id                uuid primary key default gen_random_uuid(),
  code              text not null check (code ~ '^[A-Z0-9]{3,20}$'),
  kind              public.promo_kind not null,
  value             numeric(10,2) not null check (value > 0),
  note              text check (note is null or char_length(note) <= 120),
  min_subtotal      numeric(10,2) not null default 0 check (min_subtotal >= 0),
  weekday           smallint check (weekday between 0 and 6),      -- 0 = Sunday … 2 = Tuesday (Asia/Manila)
  first_order_only  boolean not null default false,
  max_uses          integer check (max_uses > 0),
  times_used        integer not null default 0 check (times_used >= 0),
  starts_at         timestamptz,
  ends_at           timestamptz,
  is_active         boolean not null default true,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  constraint promo_percent_range_chk check (kind <> 'percent' or value <= 100),
  constraint promo_window_chk check (starts_at is null or ends_at is null or ends_at > starts_at),
  constraint promo_usage_chk check (max_uses is null or times_used <= max_uses)
);
-- "No duplicate promo codes" (codes are stored upper-case)
create unique index promo_codes_code_active_key on public.promo_codes (code) where is_active;

-- ---------- Orders -----------------------------------------------------------
create table public.orders (
  id                 uuid primary key default gen_random_uuid(),
  claim_code         text not null unique default public.next_claim_code()
                       check (claim_code ~ '^LND-[0-9]{4,}$'),
  customer_id        uuid references public.profiles (id) on delete set null,
  customer_name      text not null check (char_length(btrim(customer_name)) between 2 and 100),
  customer_mobile    text check (customer_mobile ~ '^09[0-9]{9}$'),
  channel            text not null check (channel in ('app', 'counter')),
  fulfillment        public.fulfillment_type not null,
  status             public.order_status not null default 'Booked',
  -- address snapshot (kept even if the saved address is edited later)
  address_id         uuid references public.addresses (id) on delete set null,
  addr_house_street  text,
  addr_barangay      text,
  addr_city          text,
  addr_landmark      text,
  schedule_date      date,
  time_slot          text,
  payment_method     public.payment_method not null default 'Cash',   -- customer's preferred method
  -- bill (snapshot; recomputed only by record_weight)
  promo_id           uuid references public.promo_codes (id) on delete set null,
  promo_code         text,
  promo_kind         public.promo_kind,
  promo_value        numeric(10,2),
  points_redeemed    integer not null default 0 check (points_redeemed >= 0),
  items_subtotal     numeric(10,2) not null default 0 check (items_subtotal >= 0),
  promo_discount     numeric(10,2) not null default 0 check (promo_discount >= 0),
  points_discount    numeric(10,2) not null default 0 check (points_discount >= 0),
  delivery_fee       numeric(10,2) not null default 0 check (delivery_fee >= 0),
  total_amount       numeric(10,2) not null default 0 check (total_amount >= 0),
  estimated_total    numeric(10,2) not null default 0 check (estimated_total >= 0),
  bill_is_final      boolean not null default false,
  amount_paid        numeric(10,2) not null default 0 check (amount_paid >= 0),  -- verified payments minus refunds
  payment_status     text generated always as (
                       case when amount_paid >= total_amount then 'Paid'
                            when amount_paid > 0 then 'Partial'
                            else 'Unpaid' end) stored,
  loads              integer check (loads is null or loads > 0),
  notes              text check (notes is null or char_length(notes) <= 300),
  created_by         uuid references public.profiles (id) on delete set null,
  handled_by         uuid references public.profiles (id) on delete set null,
  received_at        timestamptz,
  completed_at       timestamptz,
  cancelled_at       timestamptz,
  cancel_reason      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint orders_address_required_chk check (
    fulfillment = 'Walk-in'
    or (coalesce(btrim(addr_house_street), '') <> '' and coalesce(btrim(addr_barangay), '') <> ''
        and coalesce(btrim(addr_city), '') <> '')),
  constraint orders_total_math_chk check (
    total_amount = items_subtotal - promo_discount - points_discount + delivery_fee),
  constraint orders_discount_cap_chk check (promo_discount + points_discount <= items_subtotal),
  -- Defense in depth for the "unpaid completion lock" (RPCs check first with a friendly error)
  constraint orders_completed_paid_chk check (status <> 'Completed' or amount_paid >= total_amount),
  constraint orders_promo_snapshot_chk check ((promo_id is null) = (promo_code is null))
);
create index orders_status_idx        on public.orders (status) where status not in ('Completed', 'Cancelled');
create index orders_customer_idx      on public.orders (customer_id, created_at desc);
create index orders_created_idx       on public.orders (created_at desc);
create index orders_name_search_idx   on public.orders (lower(customer_name));
create trigger orders_touch before update on public.orders
  for each row execute function public.touch_updated_at();

create table public.order_items (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  service_id     uuid not null references public.services (id) on delete restrict,
  service_name   text not null,
  kind           public.service_kind not null,
  unit           public.service_unit not null,
  unit_price     numeric(10,2) not null check (unit_price >= 0),
  min_qty        numeric(8,2)  not null default 0 check (min_qty >= 0),
  estimated_qty  numeric(8,2)  not null check (estimated_qty > 0),
  actual_qty     numeric(8,2)  check (actual_qty is null or actual_qty > 0),
  billable_qty   numeric(8,2)  not null check (billable_qty > 0),
  line_total     numeric(10,2) not null check (line_total >= 0),
  created_at     timestamptz not null default now()
);
create index order_items_order_idx on public.order_items (order_id);

-- ---------- Payments ---------------------------------------------------------
create table public.payments (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete restrict,
  kind           public.payment_kind  not null default 'Payment',
  method         public.payment_method not null,
  amount         numeric(10,2) not null check (amount > 0 and amount <= 100000),
  wallet_number  text,
  reference_no   text,
  state          public.payment_state not null default 'Verified',
  recorded_by    uuid references public.profiles (id) on delete set null,
  verified_by    uuid references public.profiles (id) on delete set null,
  verified_at    timestamptz,
  note           text check (note is null or char_length(note) <= 200),
  created_at     timestamptz not null default now(),
  -- e-wallet payments need an 11-digit 09 number and an 8–13 digit reference; cash needs neither
  constraint payments_wallet_fields_chk check (
    (method = 'Cash' and wallet_number is null and reference_no is null)
    or (method <> 'Cash' and wallet_number ~ '^09[0-9]{9}$' and reference_no ~ '^[0-9]{8,13}$'))
);
create index payments_order_idx   on public.payments (order_id);
create index payments_created_idx on public.payments (created_at desc);
-- A reference number can be used once per e-wallet (rejected entries don't block a retry)
create unique index payments_reference_key on public.payments (method, reference_no)
  where reference_no is not null and state <> 'Rejected';

-- ---------- Machines ---------------------------------------------------------
create table public.machines (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique check (code ~ '^[WD][0-9]{1,2}$'),
  type              public.machine_type not null,
  status            public.machine_status not null default 'Available',
  current_order_id  uuid references public.orders (id) on delete restrict,
  capacity_kg       numeric(5,2) not null default 7 check (capacity_kg > 0),
  notes             text,
  updated_at        timestamptz not null default now(),
  constraint machines_in_use_order_chk check ((status = 'In Use') = (current_order_id is not null)),
  constraint machines_code_type_chk check (
    (type = 'Washer' and code like 'W%') or (type = 'Dryer' and code like 'D%'))
);
-- An order occupies at most one machine at a time → no double allocation
create unique index machines_one_per_order_key on public.machines (current_order_id)
  where current_order_id is not null;
create trigger machines_touch before update on public.machines
  for each row execute function public.touch_updated_at();

-- ---------- Supplies ---------------------------------------------------------
create table public.supplies (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(btrim(name)) between 2 and 60),
  unit           text not null check (unit in ('L', 'mL', 'kg', 'g', 'pcs', 'pack')),
  stock          numeric(12,3) not null default 0 check (stock >= 0),
  reorder_level  numeric(12,3) not null default 0 check (reorder_level >= 0),
  use_per_load   numeric(10,3) not null default 0 check (use_per_load >= 0),
  cost_per_unit  numeric(10,2) not null default 0 check (cost_per_unit >= 0),
  is_low_stock   boolean generated always as (stock <= reorder_level) stored,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- "No duplicate supply names"
create unique index supplies_name_active_key on public.supplies (lower(btrim(name))) where is_active;
create trigger supplies_touch before update on public.supplies
  for each row execute function public.touch_updated_at();

create table public.supply_transactions (
  id           bigint generated always as identity primary key,
  supply_id    uuid not null references public.supplies (id) on delete restrict,
  order_id     uuid references public.orders (id) on delete set null,
  kind         public.supply_txn_kind not null,
  qty_change   numeric(12,3) not null,
  stock_after  numeric(12,3) not null check (stock_after >= 0),
  shortfall    numeric(12,3) not null default 0 check (shortfall >= 0),
  actor_id     uuid references public.profiles (id) on delete set null,
  note         text,
  created_at   timestamptz not null default now()
);
create index supply_txn_supply_idx on public.supply_transactions (supply_id, created_at desc);
-- Supplies are deducted once per order, even if a request is retried
create unique index supply_txn_one_deduction_key on public.supply_transactions (supply_id, order_id)
  where kind = 'deduction';

-- ---------- Loyalty ----------------------------------------------------------
create table public.loyalty_ledger (
  id          bigint generated always as identity primary key,
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  order_id    uuid references public.orders (id) on delete set null,
  kind        public.loyalty_kind not null,
  points      integer not null check (points <> 0),
  note        text,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint loyalty_sign_chk check (
    (kind = 'earn' and points > 0) or (kind = 'redeem' and points < 0)
    or (kind = 'reversal' and points > 0) or kind = 'adjustment')
);
create index loyalty_profile_idx on public.loyalty_ledger (profile_id, created_at desc);
-- Exactly-once point awards/redemptions per order (race-proof, retry-proof)
create unique index loyalty_one_earn_key     on public.loyalty_ledger (order_id) where kind = 'earn';
create unique index loyalty_one_redeem_key   on public.loyalty_ledger (order_id) where kind = 'redeem';
create unique index loyalty_one_reversal_key on public.loyalty_ledger (order_id) where kind = 'reversal';

create view public.customer_points with (security_invoker = true) as
  select profile_id, coalesce(sum(points), 0)::integer as balance
  from public.loyalty_ledger group by profile_id;

-- ---------- Feedback ---------------------------------------------------------
create table public.feedback (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null unique references public.orders (id) on delete cascade,
  customer_id  uuid not null references public.profiles (id) on delete cascade,
  handled_by   uuid references public.profiles (id) on delete set null,
  rating       smallint not null check (rating between 1 and 5),
  comment      text check (comment is null or char_length(comment) <= 500),
  created_at   timestamptz not null default now()
);
create index feedback_created_idx on public.feedback (created_at desc);

-- ---------- Notifications & push --------------------------------------------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  order_id    uuid references public.orders (id) on delete cascade,
  title       text not null,
  body        text not null,
  read_at     timestamptz,
  pushed_at   timestamptz,          -- set by the push worker after Expo/FCM delivery
  created_at  timestamptz not null default now()
);
create index notifications_inbox_idx on public.notifications (profile_id, created_at desc);
create index notifications_unpushed_idx on public.notifications (created_at) where pushed_at is null;

create table public.device_tokens (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  token       text not null unique,          -- ExponentPushToken[...] or FCM token
  platform    text not null check (platform in ('ios', 'android', 'web')),
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);
create index device_tokens_profile_idx on public.device_tokens (profile_id);

-- ---------- Audit trail ------------------------------------------------------
create table public.activity_logs (
  id           bigint generated always as identity primary key,
  actor_id     uuid references public.profiles (id) on delete set null,
  actor_name   text,
  actor_role   public.app_role,
  action       text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),   -- e.g. order.status_changed
  entity_type  text not null,
  entity_id    text,
  summary      text not null,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index activity_logs_created_idx on public.activity_logs (created_at desc);
create index activity_logs_entity_idx  on public.activity_logs (entity_type, entity_id);
create index activity_logs_actor_idx   on public.activity_logs (actor_id, created_at desc);

-- The audit trail is append-only (TRUNCATE in the demo-reset script is the only exception)
create or replace function public.forbid_audit_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'AUDIT_LOG_IMMUTABLE' using detail = 'activity_logs rows cannot be updated or deleted';
end $$;
create trigger activity_logs_immutable before update or delete on public.activity_logs
  for each row execute function public.forbid_audit_mutation();

-- ---------- API idempotency (written only by the Express API) ----------------
create table public.idempotency_keys (
  actor_id      uuid not null,
  key           text not null check (char_length(key) between 8 and 100),
  method        text not null,
  path          text not null,
  request_hash  text not null,
  status_code   integer,
  response      jsonb,
  created_at    timestamptz not null default now(),
  primary key (actor_id, key)
);
create index idempotency_keys_created_idx on public.idempotency_keys (created_at);
