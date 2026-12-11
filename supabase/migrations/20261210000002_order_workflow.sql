-- =============================================================================
-- 57 Commercial Laundry · Migration 2 · Billing + order workflow RPCs
-- Every RPC runs as ONE transaction (a PostgreSQL function call is atomic) and
-- takes row locks (SELECT … FOR UPDATE) before reading state it will change.
-- Errors: RAISE EXCEPTION '<ERROR_CODE>' USING DETAIL = '<human message>'.
-- The API maps ERROR_CODE → HTTP status (see docs/API_CONTRACT.md).
-- =============================================================================

-- ---------- Small helpers -----------------------------------------------------
create or replace function public.shop_config()
returns public.shop_settings language sql stable set search_path = public as $$
  select * from shop_settings where id
$$;

create or replace function public.fulfillment_fee(p_fulfillment public.fulfillment_type)
returns numeric language sql stable set search_path = public as $$
  select case p_fulfillment
           when 'Walk-in' then fee_walk_in
           when 'Pickup & Delivery' then fee_pickup_delivery
           else fee_delivery_only end
  from shop_settings where id
$$;

create or replace function public.peso(p_amount numeric)
returns text language sql immutable as $$
  select '₱' || to_char(coalesce(p_amount, 0), 'FM999,999,990.00')
$$;

-- Resolves the acting user and enforces RBAC inside the database (defense in depth:
-- the API checks roles too, but no RPC trusts its caller blindly).
create or replace function public.require_actor(p_actor uuid, p_roles public.app_role[])
returns public.profiles language plpgsql stable set search_path = public as $$
declare
  v profiles;
begin
  select * into v from profiles where id = p_actor;
  if not found or not v.is_active then
    raise exception 'UNAUTHENTICATED' using detail = 'Unknown or inactive account';
  end if;
  if not (v.role = any (p_roles)) then
    raise exception 'FORBIDDEN' using detail = format('This action requires the %s role', array_to_string(p_roles, ' or '));
  end if;
  return v;
end $$;

create or replace function public.log_activity(
  p_actor public.profiles, p_action text, p_entity_type text, p_entity_id text,
  p_summary text, p_details jsonb default '{}'::jsonb)
returns void language sql set search_path = public as $$
  insert into activity_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, details)
  values (p_actor.id, p_actor.full_name, p_actor.role, p_action, p_entity_type, p_entity_id, p_summary,
          coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public.notify_customer(p_order public.orders, p_title text, p_body text)
returns void language sql set search_path = public as $$
  insert into notifications (profile_id, order_id, title, body)
  select p_order.customer_id, p_order.id, p_title, p_body
  where p_order.customer_id is not null;
$$;

create or replace function public.points_balance(p_profile uuid)
returns integer language sql stable set search_path = public as $$
  select coalesce(sum(points), 0)::integer from loyalty_ledger where profile_id = p_profile
$$;

-- ---------- Status machine ------------------------------------------------------
create or replace function public.allowed_next_statuses(
  p_status public.order_status, p_fulfillment public.fulfillment_type)
returns public.order_status[] language sql immutable as $$
  select case p_status
    when 'Booked'           then array['Received', 'Cancelled']::public.order_status[]
    when 'Received'         then array['Washing']::public.order_status[]
    when 'Washing'          then array['Drying']::public.order_status[]
    when 'Drying'           then array['Folding']::public.order_status[]
    when 'Folding'          then case when p_fulfillment = 'Walk-in'
                                      then array['Ready for Pickup']::public.order_status[]
                                      else array['Out for Delivery']::public.order_status[] end
    when 'Ready for Pickup' then array['Completed']::public.order_status[]
    when 'Out for Delivery' then array['Completed']::public.order_status[]
    else array[]::public.order_status[]
  end
$$;

-- Guard trigger: even a direct UPDATE (dashboard, script) cannot skip steps.
create or replace function public.guard_order_status()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status
     and not (new.status = any (allowed_next_statuses(old.status, old.fulfillment))) then
    raise exception 'INVALID_TRANSITION'
      using detail = format('%s cannot move from %s to %s', old.claim_code, old.status, new.status);
  end if;
  return new;
end $$;
create trigger orders_status_guard before update of status on public.orders
  for each row execute function public.guard_order_status();

-- ---------- Billing (pure math; mirrored 1:1 by shared/src/billing.ts) ---------
-- lines: [{kind, unit_price, min_qty, qty}]
--   service line: billable = max(qty, min_qty); add-on line: billable = qty (flat per order)
--   line_total   = round(billable × unit_price, 2)
-- promo (on the laundry subtotal only, never on the delivery fee):
--   percent → round(subtotal × value / 100, 2); fixed → min(value, subtotal)
-- points: floor(points / block) × block_value, capped at what is left after the promo
-- total = subtotal − promo − points + delivery fee
create or replace function public.calc_bill(
  p_lines jsonb, p_delivery_fee numeric, p_promo_kind public.promo_kind, p_promo_value numeric,
  p_points integer, p_block_points integer, p_block_value numeric)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_line jsonb;
  v_out jsonb := '[]'::jsonb;
  v_qty numeric; v_billable numeric; v_line_total numeric;
  v_subtotal numeric := 0; v_promo numeric := 0; v_points_value numeric := 0; v_points numeric := 0;
begin
  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_qty := round((v_line ->> 'qty')::numeric, 2);
    v_billable := case when v_line ->> 'kind' = 'addon' then v_qty
                       else greatest(v_qty, coalesce((v_line ->> 'min_qty')::numeric, 0)) end;
    v_line_total := round(v_billable * (v_line ->> 'unit_price')::numeric, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_out := v_out || jsonb_build_array(jsonb_build_object('billable_qty', v_billable, 'line_total', v_line_total));
  end loop;

  if p_promo_kind = 'percent' then
    v_promo := round(v_subtotal * p_promo_value / 100, 2);
  elsif p_promo_kind = 'fixed' then
    v_promo := least(p_promo_value, v_subtotal);
  end if;

  if coalesce(p_points, 0) > 0 then
    v_points_value := (p_points / p_block_points) * p_block_value;   -- integer division = floor
    v_points := least(v_points_value, v_subtotal - v_promo);
  end if;

  return jsonb_build_object(
    'lines', v_out,
    'items_subtotal', v_subtotal,
    'promo_discount', v_promo,
    'points_discount', v_points,
    'points_capped', v_points < v_points_value,
    'delivery_fee', coalesce(p_delivery_fee, 0),
    'total', v_subtotal - v_promo - v_points + coalesce(p_delivery_fee, 0));
end $$;

-- Washer loads: ceil(total kg of kg-priced services / kg_per_load), minimum 1
create or replace function public.calc_loads(p_kg numeric, p_kg_per_load numeric)
returns integer language sql immutable as $$
  select greatest(1, ceil(coalesce(p_kg, 0) / p_kg_per_load))::integer
$$;

-- ---------- Promo validation --------------------------------------------------
create or replace function public.resolve_promo(
  p_code text, p_customer uuid, p_subtotal numeric, p_at timestamptz, p_exclude_order uuid default null)
returns public.promo_codes language plpgsql stable set search_path = public as $$
declare
  v promo_codes;
  v_code text := upper(btrim(p_code));
  v_tz text := (select timezone from shop_settings where id);
  v_days text[] := array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
begin
  select * into v from promo_codes where code = v_code and is_active;
  if not found then
    raise exception 'PROMO_INVALID' using detail = format('Promo code %s is not valid', v_code);
  end if;
  if v.starts_at is not null and p_at < v.starts_at then
    raise exception 'PROMO_NOT_STARTED' using detail = format('%s starts on %s', v_code, to_char(v.starts_at at time zone v_tz, 'Mon DD, YYYY'));
  end if;
  if v.ends_at is not null and p_at >= v.ends_at then
    raise exception 'PROMO_EXPIRED' using detail = format('%s has expired', v_code);
  end if;
  if v.weekday is not null and extract(dow from (p_at at time zone v_tz))::int <> v.weekday then
    raise exception 'PROMO_WRONG_DAY' using detail = format('%s is valid on %ss only', v_code, v_days[v.weekday + 1]);
  end if;
  if v.max_uses is not null and v.times_used >= v.max_uses then
    raise exception 'PROMO_USED_UP' using detail = format('%s has reached its usage limit', v_code);
  end if;
  if p_subtotal < v.min_subtotal then
    raise exception 'PROMO_MIN_SUBTOTAL' using detail = format('%s needs a laundry subtotal of at least %s', v_code, peso(v.min_subtotal));
  end if;
  if v.first_order_only then
    if p_customer is null then
      raise exception 'PROMO_ACCOUNT_REQUIRED' using detail = format('%s needs a customer account', v_code);
    end if;
    if exists (select 1 from orders
               where customer_id = p_customer and status <> 'Cancelled'
                 and (p_exclude_order is null or id <> p_exclude_order)) then
      raise exception 'PROMO_FIRST_ORDER_ONLY' using detail = format('%s is for first orders only', v_code);
    end if;
  end if;
  return v;
end $$;

-- ---------- Quote builder (validation + snapshot + bill), shared by quote/create ----
create or replace function public.build_quote(
  p_customer uuid, p_items jsonb, p_fulfillment public.fulfillment_type,
  p_promo_code text, p_points integer, p_at timestamptz, p_lock boolean default false)
returns jsonb language plpgsql set search_path = public as $$
declare
  s shop_settings := shop_config();
  v_item jsonb; v_svc services; v_qty numeric;
  v_inputs jsonb := '[]'::jsonb; v_snap jsonb := '[]'::jsonb; v_seen uuid[] := '{}';
  v_has_service boolean := false; v_pre jsonb; v_promo promo_codes; v_bill jsonb; v_balance integer;
  v_points integer := coalesce(p_points, 0);
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VALIDATION_ERROR' using detail = 'Choose at least one service';
  end if;
  if jsonb_array_length(p_items) > 10 then
    raise exception 'VALIDATION_ERROR' using detail = 'An order can have at most 10 items';
  end if;
  -- Serialize concurrent orders of the same customer (points + first-order promos)
  if p_lock and p_customer is not null then
    perform 1 from profiles where id = p_customer for update;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_svc from services where id = (v_item ->> 'service_id')::uuid and is_active;
    if not found then
      raise exception 'SERVICE_NOT_FOUND' using detail = 'A selected service is no longer offered';
    end if;
    if v_svc.id = any (v_seen) then
      raise exception 'VALIDATION_ERROR' using detail = format('%s was added twice', v_svc.name);
    end if;
    v_seen := v_seen || v_svc.id;
    v_qty := coalesce((v_item ->> 'qty')::numeric, case when v_svc.kind = 'addon' then 1 end);
    if v_qty is null or v_qty <= 0 or v_qty > 500 then
      raise exception 'VALIDATION_ERROR' using detail = format('Enter a quantity for %s between 0.01 and 500', v_svc.name);
    end if;
    if v_qty <> round(v_qty, 2) then
      raise exception 'VALIDATION_ERROR' using detail = format('%s quantity can have at most 2 decimal places', v_svc.name);
    end if;
    if v_svc.unit <> 'kg' and v_qty <> trunc(v_qty) then
      raise exception 'VALIDATION_ERROR' using detail = format('%s is counted in whole %s', v_svc.name, v_svc.unit);
    end if;
    if v_svc.kind = 'service' then v_has_service := true; end if;
    v_inputs := v_inputs || jsonb_build_array(jsonb_build_object(
      'kind', v_svc.kind, 'unit_price', v_svc.price, 'min_qty', v_svc.min_qty, 'qty', v_qty));
    v_snap := v_snap || jsonb_build_array(jsonb_build_object(
      'service_id', v_svc.id, 'service_name', v_svc.name, 'kind', v_svc.kind, 'unit', v_svc.unit,
      'unit_price', v_svc.price, 'min_qty', v_svc.min_qty, 'qty', v_qty));
  end loop;
  if not v_has_service then
    raise exception 'VALIDATION_ERROR' using detail = 'Add-ons need a main service';
  end if;

  v_pre := calc_bill(v_inputs, 0, null, null, 0, s.redeem_block_points, s.redeem_block_value);

  if nullif(btrim(coalesce(p_promo_code, '')), '') is not null then
    if p_lock then
      perform 1 from promo_codes where code = upper(btrim(p_promo_code)) and is_active for update;
    end if;
    v_promo := resolve_promo(p_promo_code, p_customer, (v_pre ->> 'items_subtotal')::numeric, p_at);
  end if;

  if v_points < 0 then
    raise exception 'VALIDATION_ERROR' using detail = 'Points cannot be negative';
  end if;
  if p_customer is not null then
    v_balance := points_balance(p_customer);
  end if;
  if v_points > 0 then
    if p_customer is null then
      raise exception 'POINTS_ACCOUNT_REQUIRED' using detail = 'Only registered customers can redeem points';
    end if;
    if v_points % s.redeem_block_points <> 0 then
      raise exception 'INVALID_POINTS' using detail = format('Points are redeemed in blocks of %s', s.redeem_block_points);
    end if;
    if v_balance < v_points then
      raise exception 'INSUFFICIENT_POINTS' using detail = format('Only %s points available; %s requested', v_balance, v_points);
    end if;
  end if;

  v_bill := calc_bill(v_inputs, fulfillment_fee(p_fulfillment), v_promo.kind, v_promo.value,
                      v_points, s.redeem_block_points, s.redeem_block_value);

  select jsonb_agg(t.sn || (v_bill -> 'lines' -> (t.ord::int - 1)) order by t.ord)
    into v_snap
  from jsonb_array_elements(v_snap) with ordinality as t (sn, ord);

  return jsonb_build_object(
    'lines', v_snap,
    'bill', v_bill - 'lines',
    'promo', case when v_promo.id is null then null
                  else jsonb_build_object('id', v_promo.id, 'code', v_promo.code, 'kind', v_promo.kind,
                                          'value', v_promo.value, 'note', v_promo.note) end,
    'points_balance', v_balance);
end $$;

-- Full order document used by every RPC response and GET /orders/:id
create or replace function public.order_json(p_order_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(o) || jsonb_build_object(
    'balance', greatest(o.total_amount - o.amount_paid, 0),
    'refund_due', greatest(o.amount_paid - o.total_amount, 0),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.kind desc, i.created_at)
                       from order_items i where i.order_id = o.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at)
                          from payments p where p.order_id = o.id), '[]'::jsonb),
    'machine', (select jsonb_build_object('id', m.id, 'code', m.code, 'type', m.type)
                from machines m where m.current_order_id = o.id),
    'handled_by_name', (select full_name from profiles where id = o.handled_by),
    'feedback', (select jsonb_build_object('rating', f.rating, 'comment', f.comment, 'created_at', f.created_at)
                 from feedback f where f.order_id = o.id),
    'next_statuses', to_jsonb(allowed_next_statuses(o.status, o.fulfillment)))
  from orders o where o.id = p_order_id
$$;

-- ---------- RPC: quote_order (no writes) -----------------------------------------
create or replace function public.quote_order(p_actor uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Customer','Staff','Admin']::app_role[]);
  v_customer uuid := case when v_actor.role = 'Customer' then v_actor.id
                          else nullif(p_input ->> 'customer_id', '')::uuid end;
begin
  return build_quote(v_customer, p_input -> 'items', (p_input ->> 'fulfillment')::fulfillment_type,
                     p_input ->> 'promo_code', coalesce((p_input ->> 'points_to_redeem')::int, 0), now(), false);
end $$;

-- ---------- RPC: create_order ---------------------------------------------------
-- Customer (app): status Booked, estimated bill. Staff counter Walk-in / Delivery Only:
-- laundry is weighed at the counter → status Received, final bill.
create or replace function public.create_order(p_actor uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  s shop_settings := shop_config();
  v_actor profiles := require_actor(p_actor, array['Customer','Staff','Admin']::app_role[]);
  v_fulfillment fulfillment_type := (p_input ->> 'fulfillment')::fulfillment_type;
  v_customer profiles; v_quote jsonb; v_bill jsonb; v_line jsonb; v_order orders;
  v_addr jsonb := coalesce(p_input -> 'address', '{}'::jsonb);
  v_address addresses; v_address_id uuid := nullif(p_input ->> 'address_id', '')::uuid;
  v_is_counter boolean := v_actor.role in ('Staff', 'Admin');
  v_final boolean; v_status order_status; v_points integer := coalesce((p_input ->> 'points_to_redeem')::int, 0);
  v_name text; v_mobile text; v_pay jsonb := p_input -> 'payment'; v_pay_amount numeric;
  v_date date := nullif(p_input ->> 'schedule_date', '')::date; v_slot text := nullif(p_input ->> 'time_slot', '');
  v_today date := (now() at time zone s.timezone)::date;
begin
  if v_fulfillment is null then
    raise exception 'VALIDATION_ERROR' using detail = 'Choose Walk-in, Pickup & Delivery or Delivery Only';
  end if;

  -- Who is the customer?
  if not v_is_counter then
    v_customer := v_actor;
  elsif nullif(p_input ->> 'customer_id', '') is not null then
    select * into v_customer from profiles where id = (p_input ->> 'customer_id')::uuid and role = 'Customer';
    if not found then raise exception 'CUSTOMER_NOT_FOUND' using detail = 'Customer account not found'; end if;
  elsif nullif(p_input ->> 'customer_mobile', '') is not null then
    -- link a walk-in to an existing account by mobile number so points still accrue
    select * into v_customer from profiles where mobile = p_input ->> 'customer_mobile' and role = 'Customer';
  end if;
  v_name := coalesce(v_customer.full_name, nullif(btrim(p_input ->> 'customer_name'), ''));
  v_mobile := coalesce(v_customer.mobile, nullif(btrim(p_input ->> 'customer_mobile'), ''));
  if v_name is null then raise exception 'VALIDATION_ERROR' using detail = 'Customer name is required'; end if;
  if v_mobile is not null and v_mobile !~ '^09[0-9]{9}$' then
    raise exception 'VALIDATION_ERROR' using detail = 'Mobile number must be 11 digits starting with 09';
  end if;

  -- Schedule
  if v_date is not null and (v_date < v_today or v_date > v_today + 30) then
    raise exception 'VALIDATION_ERROR' using detail = 'Pick a date from today up to 30 days ahead';
  end if;
  if v_slot is not null and not (v_slot = any (s.time_slots)) then
    raise exception 'VALIDATION_ERROR' using detail = format('Time slot must be one of: %s', array_to_string(s.time_slots, ', '));
  end if;
  if v_fulfillment = 'Pickup & Delivery' and not v_is_counter and (v_date is null or v_slot is null) then
    raise exception 'VALIDATION_ERROR' using detail = 'Pickup orders need a pickup date and time slot';
  end if;

  -- Address (required for pickup/delivery)
  if v_fulfillment <> 'Walk-in' then
    if v_address_id is not null then
      select * into v_address from addresses where id = v_address_id and profile_id = v_customer.id;
      if not found then raise exception 'ADDRESS_NOT_FOUND' using detail = 'Saved address not found'; end if;
      v_addr := jsonb_build_object('house_street', v_address.house_street, 'barangay', v_address.barangay,
                                   'city', v_address.city, 'landmark', v_address.landmark);
    end if;
    if coalesce(btrim(v_addr ->> 'house_street'), '') = '' or coalesce(btrim(v_addr ->> 'barangay'), '') = ''
       or coalesce(btrim(v_addr ->> 'city'), '') = '' then
      raise exception 'ADDRESS_REQUIRED' using detail = 'House/unit no. and street, barangay and city are required for pickup or delivery';
    end if;
    if v_address_id is null and coalesce((p_input ->> 'save_address')::boolean, false) and v_customer.id is not null then
      insert into addresses (profile_id, house_street, barangay, city, landmark, is_default)
      values (v_customer.id, btrim(v_addr ->> 'house_street'), btrim(v_addr ->> 'barangay'), btrim(v_addr ->> 'city'),
              nullif(btrim(v_addr ->> 'landmark'), ''),
              not exists (select 1 from addresses where profile_id = v_customer.id and is_default))
      returning id into v_address_id;
    end if;
  end if;

  -- Bill (locks the customer row and the promo row for the rest of the transaction)
  v_quote := build_quote(v_customer.id, p_input -> 'items', v_fulfillment, p_input ->> 'promo_code', v_points, now(), true);
  v_bill := v_quote -> 'bill';
  if (v_bill ->> 'points_capped')::boolean then
    raise exception 'POINTS_EXCEED_BILL' using detail = 'Redeem fewer points: the discount is larger than the laundry subtotal';
  end if;

  v_final := v_is_counter and v_fulfillment <> 'Pickup & Delivery';
  v_status := case when v_final then 'Received' else 'Booked' end;

  insert into orders (customer_id, customer_name, customer_mobile, channel, fulfillment, status,
                      address_id, addr_house_street, addr_barangay, addr_city, addr_landmark,
                      schedule_date, time_slot, payment_method,
                      promo_id, promo_code, promo_kind, promo_value, points_redeemed,
                      items_subtotal, promo_discount, points_discount, delivery_fee, total_amount, estimated_total,
                      bill_is_final, notes, created_by, handled_by, received_at)
  values (v_customer.id, v_name, v_mobile, case when v_is_counter then 'counter' else 'app' end, v_fulfillment, v_status,
          v_address_id,
          case when v_fulfillment <> 'Walk-in' then btrim(v_addr ->> 'house_street') end,
          case when v_fulfillment <> 'Walk-in' then btrim(v_addr ->> 'barangay') end,
          case when v_fulfillment <> 'Walk-in' then btrim(v_addr ->> 'city') end,
          case when v_fulfillment <> 'Walk-in' then nullif(btrim(v_addr ->> 'landmark'), '') end,
          v_date, v_slot, coalesce((p_input ->> 'payment_method')::payment_method, 'Cash'),
          (v_quote -> 'promo' ->> 'id')::uuid, v_quote -> 'promo' ->> 'code',
          (v_quote -> 'promo' ->> 'kind')::promo_kind, (v_quote -> 'promo' ->> 'value')::numeric, v_points,
          (v_bill ->> 'items_subtotal')::numeric, (v_bill ->> 'promo_discount')::numeric,
          (v_bill ->> 'points_discount')::numeric, (v_bill ->> 'delivery_fee')::numeric,
          (v_bill ->> 'total')::numeric, (v_bill ->> 'total')::numeric,
          v_final, nullif(btrim(p_input ->> 'notes'), ''), v_actor.id,
          case when v_is_counter then v_actor.id end, case when v_final then now() end)
  returning * into v_order;

  for v_line in select * from jsonb_array_elements(v_quote -> 'lines') loop
    insert into order_items (order_id, service_id, service_name, kind, unit, unit_price, min_qty,
                             estimated_qty, actual_qty, billable_qty, line_total)
    values (v_order.id, (v_line ->> 'service_id')::uuid, v_line ->> 'service_name', (v_line ->> 'kind')::service_kind,
            (v_line ->> 'unit')::service_unit, (v_line ->> 'unit_price')::numeric, (v_line ->> 'min_qty')::numeric,
            (v_line ->> 'qty')::numeric, case when v_final then (v_line ->> 'qty')::numeric end,
            (v_line ->> 'billable_qty')::numeric, (v_line ->> 'line_total')::numeric);
  end loop;

  if v_order.promo_id is not null then
    update promo_codes set times_used = times_used + 1 where id = v_order.promo_id;
  end if;
  if v_points > 0 then
    insert into loyalty_ledger (profile_id, order_id, kind, points, note, created_by)
    values (v_customer.id, v_order.id, 'redeem', -v_points,
            format('Redeemed for %s off %s', peso(v_order.points_discount), v_order.claim_code), v_actor.id);
  end if;

  -- Optional payment captured with the order (customer e-wallet → Pending until staff verify)
  if v_pay is not null and jsonb_typeof(v_pay) = 'object' then
    v_pay_amount := coalesce((v_pay ->> 'amount')::numeric, v_order.total_amount);
    perform record_payment(p_actor, v_order.id, (v_pay ->> 'method')::payment_method, v_pay_amount,
                           nullif(v_pay ->> 'wallet_number', ''), nullif(v_pay ->> 'reference_no', ''), 'Payment', null);
  end if;

  perform log_activity(v_actor, 'order.created', 'order', v_order.claim_code,
    format('%s created %s for %s (%s, %s)', v_actor.full_name, v_order.claim_code, v_order.customer_name,
           v_order.fulfillment, peso(v_order.total_amount)),
    jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'bill', v_bill,
                       'promo', v_order.promo_code, 'points_redeemed', v_points));
  perform notify_customer(v_order,
    case when v_final then 'Laundry received' else 'Order booked' end,
    format('%s · %s bill %s. Track it anytime with your claim code.', v_order.claim_code,
           case when v_final then 'Final' else 'Estimated' end, peso(v_order.total_amount)));

  return order_json(v_order.id);
end $$;

-- ---------- RPC: record_weight (shop weighing confirms the final bill) ----------
-- p_items: [{ "item_id": uuid, "actual_qty": number }] — every service line must be weighed/counted.
create or replace function public.record_weight(p_actor uuid, p_order_id uuid, p_items jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  s shop_settings := shop_config();
  v_actor profiles := require_actor(p_actor, array['Staff','Admin']::app_role[]);
  v_order orders; v_before orders; v_item jsonb; v_row order_items; v_inputs jsonb := '[]'::jsonb;
  v_bill jsonb; v_qty numeric; i integer := 0;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND' using detail = 'Order not found'; end if;
  v_before := v_order;
  if v_order.status not in ('Booked', 'Received') then
    raise exception 'WEIGHT_LOCKED' using detail = format('%s is already %s; weight can no longer change', v_order.claim_code, v_order.status);
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_qty := (v_item ->> 'actual_qty')::numeric;
    select * into v_row from order_items where id = (v_item ->> 'item_id')::uuid and order_id = v_order.id;
    if not found then raise exception 'VALIDATION_ERROR' using detail = 'Item does not belong to this order'; end if;
    if v_qty is null or v_qty <= 0 or v_qty > 500 or v_qty <> round(v_qty, 2)
       or (v_row.unit <> 'kg' and v_qty <> trunc(v_qty)) then
      raise exception 'VALIDATION_ERROR' using detail = format('Enter a valid quantity for %s', v_row.service_name);
    end if;
    update order_items set actual_qty = v_qty where id = v_row.id;
  end loop;

  if exists (select 1 from order_items where order_id = v_order.id and kind = 'service' and actual_qty is null) then
    raise exception 'WEIGHT_REQUIRED' using detail = 'Enter the actual weight or count for every service';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'unit_price', unit_price, 'min_qty', min_qty,
                                               'qty', coalesce(actual_qty, estimated_qty)) order by created_at, id), '[]'::jsonb)
    into v_inputs from order_items where order_id = v_order.id;
  v_bill := calc_bill(v_inputs, v_order.delivery_fee, v_order.promo_kind, v_order.promo_value,
                      v_order.points_redeemed, s.redeem_block_points, s.redeem_block_value);

  for v_row in select * from order_items where order_id = v_order.id order by created_at, id loop
    update order_items
       set billable_qty = (v_bill -> 'lines' -> i ->> 'billable_qty')::numeric,
           line_total   = (v_bill -> 'lines' -> i ->> 'line_total')::numeric
     where id = v_row.id;
    i := i + 1;
  end loop;

  update orders
     set items_subtotal = (v_bill ->> 'items_subtotal')::numeric,
         promo_discount = (v_bill ->> 'promo_discount')::numeric,
         points_discount = (v_bill ->> 'points_discount')::numeric,
         total_amount = (v_bill ->> 'total')::numeric,
         bill_is_final = true,
         status = case when status = 'Booked' then 'Received'::order_status else status end,
         received_at = coalesce(received_at, now()),
         handled_by = coalesce(handled_by, v_actor.id)
   where id = v_order.id
  returning * into v_order;

  perform log_activity(v_actor, 'order.weighed', 'order', v_order.claim_code,
    format('%s weighed %s: %s → %s', v_actor.full_name, v_order.claim_code, peso(v_before.total_amount), peso(v_order.total_amount)),
    jsonb_build_object('order_id', v_order.id, 'before_total', v_before.total_amount, 'after_total', v_order.total_amount,
                       'items', p_items, 'points_capped', v_bill -> 'points_capped'));
  perform notify_customer(v_order, 'Final bill confirmed',
    format('%s weighed at the shop. Final bill %s (estimate was %s). Balance: %s.', v_order.claim_code,
           peso(v_order.total_amount), peso(v_order.estimated_total), peso(greatest(v_order.total_amount - v_order.amount_paid, 0))));
  return order_json(v_order.id);
end $$;

-- ---------- RPC: advance_order_status -------------------------------------------
-- p_expected = the status the client saw (optimistic check against stale screens)
create or replace function public.advance_order_status(
  p_actor uuid, p_order_id uuid, p_next public.order_status, p_expected public.order_status default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  s shop_settings := shop_config();
  v_actor profiles := require_actor(p_actor, array['Staff','Admin']::app_role[]);
  v_order orders; v_prev order_status; v_machine machines; v_supply supplies;
  v_kg numeric; v_loads integer; v_need numeric; v_new numeric; v_short numeric;
  v_deductions jsonb := '[]'::jsonb; v_low jsonb := '[]'::jsonb; v_points integer := 0; v_freed text;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND' using detail = 'Order not found'; end if;
  v_prev := v_order.status;
  if p_expected is not null and v_order.status <> p_expected then
    raise exception 'STALE_STATUS' using detail = format('%s is now %s (you saw %s). Refresh and try again.', v_order.claim_code, v_order.status, p_expected);
  end if;
  if p_next = 'Cancelled' then
    raise exception 'INVALID_TRANSITION' using detail = 'Use cancel_order to cancel';
  end if;
  if not (p_next = any (allowed_next_statuses(v_order.status, v_order.fulfillment))) then
    raise exception 'INVALID_TRANSITION' using detail = format('%s cannot move from %s to %s', v_order.claim_code, v_order.status, p_next);
  end if;

  if p_next = 'Received' and not v_order.bill_is_final then
    raise exception 'WEIGHT_REQUIRED' using detail = 'Weigh the laundry first to confirm the final bill';

  elsif p_next = 'Washing' then
    select * into v_machine from machines
     where type = 'Washer' and status = 'Available' order by code for update skip locked limit 1;
    if not found then
      raise exception 'NO_WASHER_AVAILABLE' using detail = 'All washers are in use or under maintenance';
    end if;
    update machines set status = 'In Use', current_order_id = v_order.id where id = v_machine.id;

    select coalesce(sum(coalesce(actual_qty, estimated_qty)), 0) into v_kg
      from order_items where order_id = v_order.id and kind = 'service' and unit = 'kg';
    v_loads := calc_loads(v_kg, s.kg_per_load);

    -- Deduct supplies per load; lock rows in a fixed order to avoid deadlocks
    for v_supply in select * from supplies where is_active and use_per_load > 0 order by id for update loop
      v_need := round(v_supply.use_per_load * v_loads, 3);
      v_new := greatest(v_supply.stock - v_need, 0);
      v_short := greatest(v_need - v_supply.stock, 0);
      update supplies set stock = v_new where id = v_supply.id;
      insert into supply_transactions (supply_id, order_id, kind, qty_change, stock_after, shortfall, actor_id, note)
      values (v_supply.id, v_order.id, 'deduction', v_new - v_supply.stock, v_new, v_short, v_actor.id,
              format('%s load(s) for %s', v_loads, v_order.claim_code));
      v_deductions := v_deductions || jsonb_build_array(jsonb_build_object(
        'supply', v_supply.name, 'unit', v_supply.unit, 'used', v_supply.stock - v_new, 'stock_after', v_new, 'shortfall', v_short));
      if v_new <= v_supply.reorder_level then
        v_low := v_low || jsonb_build_array(jsonb_build_object('supply', v_supply.name, 'stock', v_new,
                                                               'reorder_level', v_supply.reorder_level, 'unit', v_supply.unit));
      end if;
    end loop;
    update orders set loads = v_loads where id = v_order.id;

  elsif p_next = 'Drying' then
    update machines set status = 'Available', current_order_id = null
     where current_order_id = v_order.id and type = 'Washer' returning code into v_freed;
    select * into v_machine from machines
     where type = 'Dryer' and status = 'Available' order by code for update skip locked limit 1;
    if not found then
      raise exception 'NO_DRYER_AVAILABLE' using detail = 'All dryers are in use or under maintenance';
    end if;
    update machines set status = 'In Use', current_order_id = v_order.id where id = v_machine.id;

  elsif p_next = 'Folding' then
    update machines set status = 'Available', current_order_id = null
     where current_order_id = v_order.id and type = 'Dryer' returning code into v_freed;

  elsif p_next = 'Completed' then
    -- Pending e-wallet money is checked first: "record the payment" would invite collecting it twice.
    if exists (select 1 from payments where order_id = v_order.id and state = 'Pending') then
      raise exception 'PAYMENT_PENDING_REVIEW' using detail = format(
        '%s has an e-wallet payment of %s waiting for verification. Verify or reject it first.',
        v_order.claim_code,
        peso((select sum(amount) from payments where order_id = v_order.id and state = 'Pending')));
    end if;
    if v_order.amount_paid < v_order.total_amount then
      raise exception 'UNPAID_BALANCE' using detail = format('%s has an unpaid balance of %s. Record the payment first.',
        v_order.claim_code, peso(v_order.total_amount - v_order.amount_paid));
    end if;
    if v_order.customer_id is not null then
      v_points := floor(v_order.total_amount / s.peso_per_point)::integer;
      if v_points > 0 then
        insert into loyalty_ledger (profile_id, order_id, kind, points, note, created_by)
        values (v_order.customer_id, v_order.id, 'earn', v_points,
                format('Earned on %s (%s)', v_order.claim_code, peso(v_order.total_amount)), v_actor.id)
        on conflict (order_id) where kind = 'earn' do nothing;
        if not found then v_points := 0; end if;
      end if;
    end if;
  end if;

  update orders
     set status = p_next,
         completed_at = case when p_next = 'Completed' then now() else completed_at end,
         handled_by = coalesce(handled_by, v_actor.id)
   where id = v_order.id
  returning * into v_order;

  perform log_activity(v_actor, 'order.status_changed', 'order', v_order.claim_code,
    format('%s moved %s from %s to %s', v_actor.full_name, v_order.claim_code, v_prev, p_next),
    jsonb_build_object('order_id', v_order.id, 'from', v_prev, 'to', p_next, 'machine', v_machine.code,
                       'freed_machine', v_freed, 'loads', v_loads, 'supply_deductions', v_deductions,
                       'low_stock', v_low, 'points_awarded', v_points));
  if jsonb_array_length(v_low) > 0 then
    perform log_activity(v_actor, 'supply.low_stock', 'supply', null,
      format('%s supply item(s) at or below reorder level after %s', jsonb_array_length(v_low), v_order.claim_code), v_low);
  end if;

  perform notify_customer(v_order,
    case p_next when 'Washing' then 'Washing started' when 'Drying' then 'Now drying' when 'Folding' then 'Being folded'
                when 'Ready for Pickup' then 'Ready for pickup!' when 'Out for Delivery' then 'Out for delivery'
                when 'Completed' then 'Order completed' else p_next::text end,
    case p_next
      when 'Ready for Pickup' then format('%s is ready. Show your claim code at the counter. Balance: %s.',
                                          v_order.claim_code, peso(greatest(v_order.total_amount - v_order.amount_paid, 0)))
      when 'Out for Delivery' then format('%s is on its way to %s, %s.', v_order.claim_code, v_order.addr_barangay, v_order.addr_city)
      when 'Completed' then format('Thank you! %s is complete%s. Tap to rate your experience.', v_order.claim_code,
                                   case when v_points > 0 then format(' and you earned %s points', v_points) else '' end)
      else format('%s is now %s.', v_order.claim_code, p_next) end);

  return order_json(v_order.id) || jsonb_build_object(
    'transition', jsonb_build_object('from', v_prev, 'to', p_next, 'machine', v_machine.code, 'freed_machine', v_freed,
                                     'loads', v_loads, 'supply_deductions', v_deductions, 'low_stock', v_low,
                                     'points_awarded', v_points));
end $$;

-- ---------- RPC: cancel_order (Booked orders only) -------------------------------
create or replace function public.cancel_order(p_actor uuid, p_order_id uuid, p_reason text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Customer','Staff','Admin']::app_role[]);
  v_order orders;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found or (v_actor.role = 'Customer' and v_order.customer_id is distinct from v_actor.id) then
    raise exception 'ORDER_NOT_FOUND' using detail = 'Order not found';
  end if;
  if v_order.status <> 'Booked' then
    raise exception 'INVALID_TRANSITION' using detail = format('Only booked orders can be cancelled; %s is %s', v_order.claim_code, v_order.status);
  end if;
  if v_order.amount_paid > 0 then
    raise exception 'HAS_PAYMENTS' using detail = format('Refund the %s already paid before cancelling', peso(v_order.amount_paid));
  end if;

  update payments set state = 'Rejected', note = coalesce(note || ' · ', '') || 'Order cancelled',
                      verified_by = v_actor.id, verified_at = now()
   where order_id = v_order.id and state = 'Pending';
  if v_order.points_redeemed > 0 and v_order.customer_id is not null then
    insert into loyalty_ledger (profile_id, order_id, kind, points, note, created_by)
    values (v_order.customer_id, v_order.id, 'reversal', v_order.points_redeemed,
            format('Returned from cancelled %s', v_order.claim_code), v_actor.id)
    on conflict (order_id) where kind = 'reversal' do nothing;
  end if;
  if v_order.promo_id is not null then
    update promo_codes set times_used = greatest(times_used - 1, 0) where id = v_order.promo_id;
  end if;

  update orders set status = 'Cancelled', cancelled_at = now(), cancel_reason = nullif(btrim(p_reason), '')
   where id = v_order.id returning * into v_order;

  perform log_activity(v_actor, 'order.cancelled', 'order', v_order.claim_code,
    format('%s cancelled %s', v_actor.full_name, v_order.claim_code),
    jsonb_build_object('order_id', v_order.id, 'reason', p_reason, 'points_returned', v_order.points_redeemed));
  perform notify_customer(v_order, 'Order cancelled', format('%s was cancelled.', v_order.claim_code));
  return order_json(v_order.id);
end $$;
