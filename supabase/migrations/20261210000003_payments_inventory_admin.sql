-- =============================================================================
-- 57 Commercial Laundry · Migration 3 · Payments, machines, inventory, catalog admin, feedback,
-- profiles and dashboard RPCs. Same conventions as migration 2.
-- =============================================================================

-- ---------- RPC: record_payment ---------------------------------------------------
-- Staff/Admin → state Verified (counts toward amount_paid immediately).
-- Customer    → GCash/Maya only, state Pending until staff verify the reference no.
create or replace function public.record_payment(
  p_actor uuid, p_order_id uuid, p_method public.payment_method, p_amount numeric,
  p_wallet_number text default null, p_reference_no text default null,
  p_kind public.payment_kind default 'Payment', p_note text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Customer','Staff','Admin']::app_role[]);
  v_order orders; v_payment payments; v_state payment_state; v_pending numeric; v_outstanding numeric;
  v_wallet text := nullif(regexp_replace(coalesce(p_wallet_number, ''), '[\s-]', '', 'g'), '');
  v_ref text := nullif(regexp_replace(coalesce(p_reference_no, ''), '[\s-]', '', 'g'), '');
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found or (v_actor.role = 'Customer' and v_order.customer_id is distinct from v_actor.id) then
    raise exception 'ORDER_NOT_FOUND' using detail = 'Order not found';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 100000 then
    raise exception 'VALIDATION_ERROR' using detail = 'Enter an amount between ₱0.01 and ₱100,000.00';
  end if;
  if p_method = 'Cash' then
    v_wallet := null; v_ref := null;
  else
    if v_wallet is null or v_wallet !~ '^09[0-9]{9}$' then
      raise exception 'INVALID_WALLET_NUMBER' using detail = format('%s number must be 11 digits starting with 09', p_method);
    end if;
    if v_ref is null or v_ref !~ '^[0-9]{8,13}$' then
      raise exception 'INVALID_REFERENCE' using detail = 'Reference no. must be 8 to 13 digits';
    end if;
  end if;

  if v_actor.role = 'Customer' then
    if p_method = 'Cash' then
      raise exception 'FORBIDDEN' using detail = 'Cash payments are recorded by staff at the counter or on delivery';
    end if;
    if p_kind = 'Refund' then
      raise exception 'FORBIDDEN' using detail = 'Only staff can record refunds';
    end if;
    v_state := 'Pending';
  else
    v_state := 'Verified';
  end if;

  if p_kind = 'Payment' then
    if v_order.status = 'Cancelled' then
      raise exception 'ORDER_CLOSED' using detail = format('%s is cancelled', v_order.claim_code);
    end if;
    select coalesce(sum(amount), 0) into v_pending
      from payments where order_id = v_order.id and state = 'Pending' and kind = 'Payment';
    v_outstanding := v_order.total_amount - v_order.amount_paid - v_pending;
    if p_amount > v_outstanding then
      raise exception 'OVERPAYMENT' using detail = format('The remaining balance is only %s%s', peso(greatest(v_outstanding, 0)),
        case when v_pending > 0 then format(' (%s is awaiting verification)', peso(v_pending)) else '' end);
    end if;
  else
    if p_amount > v_order.amount_paid - v_order.total_amount then
      raise exception 'REFUND_EXCEEDS_CREDIT' using detail = format('Only %s can be refunded on %s',
        peso(greatest(v_order.amount_paid - v_order.total_amount, 0)), v_order.claim_code);
    end if;
  end if;

  begin
    insert into payments (order_id, kind, method, amount, wallet_number, reference_no, state,
                          recorded_by, verified_by, verified_at, note)
    values (v_order.id, p_kind, p_method, p_amount, v_wallet, v_ref, v_state, v_actor.id,
            case when v_state = 'Verified' then v_actor.id end, case when v_state = 'Verified' then now() end,
            nullif(btrim(p_note), ''))
    returning * into v_payment;
  exception when unique_violation then
    raise exception 'DUPLICATE_REFERENCE'
      using detail = format('%s reference no. %s has already been used', p_method, v_ref);
  end;

  if v_state = 'Verified' then
    update orders set amount_paid = amount_paid + case when p_kind = 'Payment' then p_amount else -p_amount end
     where id = v_order.id returning * into v_order;
  end if;

  perform log_activity(v_actor,
    case when p_kind = 'Refund' then 'payment.refunded' when v_state = 'Pending' then 'payment.submitted' else 'payment.recorded' end,
    'order', v_order.claim_code,
    format('%s %s %s %s for %s%s', v_actor.full_name,
           case when p_kind = 'Refund' then 'refunded' when v_state = 'Pending' then 'submitted' else 'recorded' end,
           p_method, peso(p_amount), v_order.claim_code, coalesce(' · ref ' || v_ref, '')),
    jsonb_build_object('order_id', v_order.id, 'payment_id', v_payment.id, 'method', p_method, 'amount', p_amount,
                       'reference_no', v_ref, 'state', v_state, 'kind', p_kind, 'amount_paid_after', v_order.amount_paid));
  if v_state = 'Verified' then
    perform notify_customer(v_order, case when p_kind = 'Refund' then 'Refund recorded' else 'Payment received' end,
      format('%s %s via %s. Balance: %s.', v_order.claim_code, peso(p_amount), p_method,
             peso(greatest(v_order.total_amount - v_order.amount_paid, 0))));
  end if;
  return order_json(v_order.id);
end $$;

-- ---------- RPC: review_payment (verify / reject a customer e-wallet payment) ------
create or replace function public.review_payment(
  p_actor uuid, p_payment_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Staff','Admin']::app_role[]);
  v_order_id uuid; v_order orders; v_payment payments;
begin
  select order_id into v_order_id from payments where id = p_payment_id;
  if not found then raise exception 'PAYMENT_NOT_FOUND' using detail = 'Payment not found'; end if;
  -- lock order first, then payment (same order as record_payment → no deadlock)
  select * into v_order from orders where id = v_order_id for update;
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.state <> 'Pending' then
    raise exception 'PAYMENT_ALREADY_REVIEWED' using detail = format('This payment is already %s', v_payment.state);
  end if;

  update payments
     set state = case when p_approve then 'Verified'::payment_state else 'Rejected'::payment_state end,
         verified_by = v_actor.id, verified_at = now(),
         note = coalesce(nullif(btrim(p_note), ''), note)
   where id = v_payment.id returning * into v_payment;
  if p_approve then
    update orders set amount_paid = amount_paid + v_payment.amount where id = v_order.id returning * into v_order;
  end if;

  perform log_activity(v_actor, case when p_approve then 'payment.verified' else 'payment.rejected' end,
    'order', v_order.claim_code,
    format('%s %s %s %s (ref %s) for %s', v_actor.full_name, case when p_approve then 'verified' else 'rejected' end,
           v_payment.method, peso(v_payment.amount), v_payment.reference_no, v_order.claim_code),
    jsonb_build_object('order_id', v_order.id, 'payment_id', v_payment.id, 'note', p_note));
  perform notify_customer(v_order,
    case when p_approve then 'Payment verified' else 'Payment not verified' end,
    case when p_approve then format('%s payment of %s for %s is verified.', v_payment.method, peso(v_payment.amount), v_order.claim_code)
         else format('We could not verify %s ref %s for %s. Please check the reference no. or pay at the counter.',
                     v_payment.method, v_payment.reference_no, v_order.claim_code) end);
  return order_json(v_order.id);
end $$;

-- ---------- RPC: set_machine_status (Admin: Maintenance ⇄ Available) ----------------
create or replace function public.set_machine_status(
  p_actor uuid, p_machine_id uuid, p_status public.machine_status, p_note text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v machines; v_prev machine_status;
begin
  if p_status = 'In Use' then
    raise exception 'VALIDATION_ERROR' using detail = 'In Use is set automatically when an order starts washing or drying';
  end if;
  select * into v from machines where id = p_machine_id for update;
  if not found then raise exception 'MACHINE_NOT_FOUND' using detail = 'Machine not found'; end if;
  if v.status = 'In Use' then
    raise exception 'MACHINE_IN_USE' using detail = format('%s is running an order; move that order forward first', v.code);
  end if;
  v_prev := v.status;
  if v_prev <> p_status then
    update machines set status = p_status, notes = coalesce(nullif(btrim(p_note), ''), notes)
     where id = v.id returning * into v;
    perform log_activity(v_actor, 'machine.status_changed', 'machine', v.code,
      format('%s set %s %s to %s', v_actor.full_name, v.type, v.code, p_status),
      jsonb_build_object('from', v_prev, 'to', p_status, 'note', p_note));
  end if;
  return to_jsonb(v);
end $$;

-- ---------- Inventory RPCs -------------------------------------------------------------
create or replace function public.restock_supply(p_actor uuid, p_supply_id uuid, p_qty numeric, p_note text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Staff','Admin']::app_role[]);
  v supplies; v_before numeric;
begin
  if p_qty is null or p_qty <= 0 or p_qty > 10000 or p_qty <> round(p_qty, 3) then
    raise exception 'VALIDATION_ERROR' using detail = 'Restock quantity must be between 0.001 and 10,000';
  end if;
  select * into v from supplies where id = p_supply_id and is_active for update;
  if not found then raise exception 'SUPPLY_NOT_FOUND' using detail = 'Supply not found'; end if;
  v_before := v.stock;
  update supplies set stock = stock + p_qty where id = v.id returning * into v;
  insert into supply_transactions (supply_id, kind, qty_change, stock_after, actor_id, note)
  values (v.id, 'restock', p_qty, v.stock, v_actor.id, nullif(btrim(p_note), ''));
  perform log_activity(v_actor, 'supply.restocked', 'supply', v.name,
    format('%s restocked %s: %s → %s %s', v_actor.full_name, v.name, trim_scale(v_before), trim_scale(v.stock), v.unit),
    jsonb_build_object('supply_id', v.id, 'qty', p_qty, 'before', v_before, 'after', v.stock));
  return to_jsonb(v);
end $$;

create or replace function public.save_supply(p_actor uuid, p_supply_id uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v supplies; v_before supplies; v_stock numeric := (p_input ->> 'stock')::numeric;
begin
  begin
    if p_supply_id is null then
      insert into supplies (name, unit, stock, reorder_level, use_per_load, cost_per_unit)
      values (btrim(p_input ->> 'name'), p_input ->> 'unit', coalesce(v_stock, 0),
              coalesce((p_input ->> 'reorder_level')::numeric, 0), coalesce((p_input ->> 'use_per_load')::numeric, 0),
              coalesce((p_input ->> 'cost_per_unit')::numeric, 0))
      returning * into v;
      if v.stock > 0 then
        insert into supply_transactions (supply_id, kind, qty_change, stock_after, actor_id, note)
        values (v.id, 'initial', v.stock, v.stock, v_actor.id, 'Starting stock');
      end if;
      perform log_activity(v_actor, 'supply.created', 'supply', v.name,
        format('%s added supply %s (%s %s)', v_actor.full_name, v.name, trim_scale(v.stock), v.unit), to_jsonb(v));
    else
      select * into v_before from supplies where id = p_supply_id and is_active for update;
      if not found then raise exception 'SUPPLY_NOT_FOUND' using detail = 'Supply not found'; end if;
      update supplies set
        name = coalesce(btrim(p_input ->> 'name'), name),
        unit = coalesce(p_input ->> 'unit', unit),
        stock = coalesce(v_stock, stock),
        reorder_level = coalesce((p_input ->> 'reorder_level')::numeric, reorder_level),
        use_per_load = coalesce((p_input ->> 'use_per_load')::numeric, use_per_load),
        cost_per_unit = coalesce((p_input ->> 'cost_per_unit')::numeric, cost_per_unit)
      where id = p_supply_id returning * into v;
      if v.stock <> v_before.stock then
        insert into supply_transactions (supply_id, kind, qty_change, stock_after, actor_id, note)
        values (v.id, 'adjustment', v.stock - v_before.stock, v.stock, v_actor.id, coalesce(p_input ->> 'note', 'Physical count'));
      end if;
      perform log_activity(v_actor, 'supply.updated', 'supply', v.name,
        format('%s updated supply %s', v_actor.full_name, v.name),
        jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v)));
    end if;
  exception
    when unique_violation then
      raise exception 'DUPLICATE_SUPPLY' using detail = format('A supply named "%s" already exists', btrim(p_input ->> 'name'));
    when check_violation or not_null_violation or invalid_text_representation then
      raise exception 'VALIDATION_ERROR' using detail = 'Check the supply name (2–60 chars), unit (L, mL, kg, g, pcs, pack) and non-negative numbers';
  end;
  return to_jsonb(v);
end $$;

create or replace function public.remove_supply(p_actor uuid, p_supply_id uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v supplies;
begin
  update supplies set is_active = false where id = p_supply_id and is_active returning * into v;
  if not found then raise exception 'SUPPLY_NOT_FOUND' using detail = 'Supply not found'; end if;
  perform log_activity(v_actor, 'supply.removed', 'supply', v.name,
    format('%s removed supply %s (stock was %s %s)', v_actor.full_name, v.name, trim_scale(v.stock), v.unit), to_jsonb(v));
  return to_jsonb(v);
end $$;

-- ---------- Catalog RPCs (services, prices, minimums, promo codes) ----------------------
create or replace function public.save_service(p_actor uuid, p_service_id uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v services; v_before services;
begin
  begin
    if p_service_id is null then
      insert into services (name, kind, unit, price, min_qty, description, sort_order)
      values (btrim(p_input ->> 'name'), coalesce((p_input ->> 'kind')::service_kind, 'service'),
              (p_input ->> 'unit')::service_unit, (p_input ->> 'price')::numeric,
              coalesce((p_input ->> 'min_qty')::numeric, case when p_input ->> 'kind' = 'addon' then 0 else 1 end),
              nullif(btrim(p_input ->> 'description'), ''), coalesce((p_input ->> 'sort_order')::int, 100))
      returning * into v;
      perform log_activity(v_actor, 'service.created', 'service', v.name,
        format('%s added %s at %s/%s%s', v_actor.full_name, v.name, peso(v.price), v.unit,
               case when v.kind = 'service' then format(' (min %s %s)', trim_scale(v.min_qty), v.unit) else '' end),
        to_jsonb(v));
    else
      select * into v_before from services where id = p_service_id and is_active for update;
      if not found then raise exception 'SERVICE_NOT_FOUND' using detail = 'Service not found'; end if;
      update services set
        name = coalesce(btrim(p_input ->> 'name'), name),
        unit = coalesce((p_input ->> 'unit')::service_unit, unit),
        price = coalesce((p_input ->> 'price')::numeric, price),
        min_qty = coalesce((p_input ->> 'min_qty')::numeric, min_qty),
        description = coalesce(nullif(btrim(p_input ->> 'description'), ''), description),
        sort_order = coalesce((p_input ->> 'sort_order')::int, sort_order)
      where id = p_service_id returning * into v;
      if v.price <> v_before.price or v.min_qty <> v_before.min_qty then
        perform log_activity(v_actor, 'price.changed', 'service', v.name,
          format('%s changed %s: %s/%s%s → %s/%s%s', v_actor.full_name, v.name,
                 peso(v_before.price), v_before.unit,
                 case when v_before.kind = 'service' then format(' min %s %s', trim_scale(v_before.min_qty), v_before.unit) else '' end,
                 peso(v.price), v.unit,
                 case when v.kind = 'service' then format(' min %s %s', trim_scale(v.min_qty), v.unit) else '' end),
          jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v)));
      else
        perform log_activity(v_actor, 'service.updated', 'service', v.name,
          format('%s updated %s', v_actor.full_name, v.name),
          jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v)));
      end if;
    end if;
  exception
    when unique_violation then
      raise exception 'DUPLICATE_SERVICE' using detail = format('A service named "%s" already exists', btrim(p_input ->> 'name'));
    when check_violation or not_null_violation or invalid_text_representation then
      raise exception 'VALIDATION_ERROR' using detail = 'Check the name (2–60 chars), unit (kg, pc, pair; add-ons use order) and a price above ₱0';
  end;
  return to_jsonb(v);
end $$;

create or replace function public.remove_service(p_actor uuid, p_service_id uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v services;
begin
  update services set is_active = false where id = p_service_id and is_active returning * into v;
  if not found then raise exception 'SERVICE_NOT_FOUND' using detail = 'Service not found'; end if;
  perform log_activity(v_actor, 'service.removed', 'service', v.name,
    format('%s removed service %s', v_actor.full_name, v.name), to_jsonb(v));
  return to_jsonb(v);
end $$;

create or replace function public.create_promo(p_actor uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v promo_codes;
begin
  begin
    insert into promo_codes (code, kind, value, note, min_subtotal, weekday, first_order_only, max_uses,
                             starts_at, ends_at, created_by)
    values (upper(btrim(p_input ->> 'code')), (p_input ->> 'kind')::promo_kind, (p_input ->> 'value')::numeric,
            nullif(btrim(p_input ->> 'note'), ''), coalesce((p_input ->> 'min_subtotal')::numeric, 0),
            (p_input ->> 'weekday')::smallint, coalesce((p_input ->> 'first_order_only')::boolean, false),
            (p_input ->> 'max_uses')::int, (p_input ->> 'starts_at')::timestamptz, (p_input ->> 'ends_at')::timestamptz,
            v_actor.id)
    returning * into v;
  exception
    when unique_violation then
      raise exception 'DUPLICATE_PROMO' using detail = format('Promo code %s already exists', upper(btrim(p_input ->> 'code')));
    when check_violation or not_null_violation or invalid_text_representation then
      raise exception 'VALIDATION_ERROR' using detail = 'Code must be 3–20 letters/digits; percent promos are 1–100%; fixed promos are above ₱0';
  end;
  perform log_activity(v_actor, 'promo.created', 'promo', v.code,
    format('%s created promo %s (%s)', v_actor.full_name, v.code,
           case when v.kind = 'percent' then v.value || '% off' else peso(v.value) || ' off' end), to_jsonb(v));
  return to_jsonb(v);
end $$;

create or replace function public.remove_promo(p_actor uuid, p_promo_id uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v promo_codes;
begin
  update promo_codes set is_active = false where id = p_promo_id and is_active returning * into v;
  if not found then raise exception 'PROMO_NOT_FOUND' using detail = 'Promo code not found'; end if;
  perform log_activity(v_actor, 'promo.removed', 'promo', v.code,
    format('%s removed promo %s (used %s times)', v_actor.full_name, v.code, v.times_used), to_jsonb(v));
  return to_jsonb(v);
end $$;

-- ---------- Feedback --------------------------------------------------------------------
create or replace function public.submit_feedback(p_actor uuid, p_order_id uuid, p_rating integer, p_comment text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Customer']::app_role[]);
  v_order orders; v feedback;
begin
  select * into v_order from orders where id = p_order_id and customer_id = v_actor.id for update;
  if not found then raise exception 'ORDER_NOT_FOUND' using detail = 'Order not found'; end if;
  if v_order.status <> 'Completed' then
    raise exception 'ORDER_NOT_COMPLETED' using detail = 'You can rate an order after it is completed';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'VALIDATION_ERROR' using detail = 'Rating must be 1 to 5 stars';
  end if;
  if char_length(coalesce(p_comment, '')) > 500 then
    raise exception 'VALIDATION_ERROR' using detail = 'Comment can be at most 500 characters';
  end if;
  begin
    insert into feedback (order_id, customer_id, handled_by, rating, comment)
    values (v_order.id, v_actor.id, v_order.handled_by, p_rating, nullif(btrim(p_comment), ''))
    returning * into v;
  exception when unique_violation then
    raise exception 'FEEDBACK_EXISTS' using detail = 'You already rated this order';
  end;
  perform log_activity(v_actor, 'feedback.submitted', 'order', v_order.claim_code,
    format('%s rated %s %s★', v_actor.full_name, v_order.claim_code, p_rating), to_jsonb(v));
  return to_jsonb(v);
end $$;

-- ---------- Profiles ----------------------------------------------------------------------
-- New Supabase Auth users always start as Customer. Roles NEVER come from user metadata
-- (users can edit their own metadata); only an Admin can promote via set_user_role.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_mobile text := nullif(regexp_replace(coalesce(new.raw_user_meta_data ->> 'mobile', ''), '[\s-]', '', 'g'), '');
begin
  if v_mobile is not null and (v_mobile !~ '^09[0-9]{9}$' or exists (select 1 from profiles where mobile = v_mobile)) then
    v_mobile := null;   -- never block sign-up; the app asks for a valid, unused number later
  end if;
  insert into profiles (id, full_name, mobile, email, role)
  values (new.id,
          coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, 'Customer'), '@', 1)),
          v_mobile, new.email, 'Customer')
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.update_profile(p_actor uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Customer','Staff','Admin']::app_role[]);
  v profiles;
begin
  begin
    update profiles set
      full_name = coalesce(nullif(btrim(p_input ->> 'full_name'), ''), full_name),
      mobile = case when p_input ? 'mobile' then nullif(regexp_replace(coalesce(p_input ->> 'mobile', ''), '[\s-]', '', 'g'), '') else mobile end
    where id = v_actor.id returning * into v;
  exception
    when unique_violation then
      raise exception 'DUPLICATE_MOBILE' using detail = 'That mobile number is already registered';
    when check_violation then
      raise exception 'VALIDATION_ERROR' using detail = 'Name must be 2–100 characters; mobile must be 11 digits starting with 09';
  end;
  -- the mobile number matters operationally (counter lookup, public tracking), so log changes
  if v.full_name is distinct from v_actor.full_name or v.mobile is distinct from v_actor.mobile then
    perform log_activity(v, 'profile.updated', 'profile', v.id::text,
      format('%s updated their profile', v.full_name),
      jsonb_build_object('before', jsonb_build_object('full_name', v_actor.full_name, 'mobile', v_actor.mobile),
                         'after',  jsonb_build_object('full_name', v.full_name, 'mobile', v.mobile)));
  end if;
  return to_jsonb(v);
end $$;

create or replace function public.set_user_role(p_actor uuid, p_profile_id uuid, p_role public.app_role)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v profiles; v_prev app_role;
begin
  if p_profile_id = v_actor.id then
    raise exception 'CANNOT_CHANGE_OWN_ROLE' using detail = 'Ask another admin to change your role';
  end if;
  select * into v from profiles where id = p_profile_id for update;
  if not found then raise exception 'USER_NOT_FOUND' using detail = 'User not found'; end if;
  v_prev := v.role;
  update profiles set role = p_role where id = v.id returning * into v;
  perform log_activity(v_actor, 'user.role_changed', 'profile', v.full_name,
    format('%s changed %s from %s to %s', v_actor.full_name, v.full_name, v_prev, p_role),
    jsonb_build_object('profile_id', v.id, 'from', v_prev, 'to', p_role));
  return to_jsonb(v);
end $$;

-- ---------- Read models ---------------------------------------------------------------------
create view public.admin_customer_directory with (security_invoker = true) as
select p.id, p.full_name, p.mobile, p.email, p.created_at,
       (select a.house_street || ', ' || a.barangay || ', ' || a.city
          from addresses a where a.profile_id = p.id order by a.is_default desc, a.created_at limit 1) as address,
       (select count(*) from orders o where o.customer_id = p.id and o.status <> 'Cancelled')::int as total_orders,
       (select coalesce(sum(o.total_amount), 0) from orders o where o.customer_id = p.id and o.status = 'Completed') as total_spent,
       (select coalesce(sum(l.points), 0) from loyalty_ledger l where l.profile_id = p.id)::int as points,
       (select max(o.created_at) from orders o where o.customer_id = p.id) as last_order_at
from profiles p
where p.role = 'Customer';

create view public.admin_feedback_list with (security_invoker = true) as
select f.id, f.rating, f.comment, f.created_at, o.claim_code, o.id as order_id,
       c.full_name as customer_name, s.full_name as staff_name
from feedback f
join orders o on o.id = f.order_id
join profiles c on c.id = f.customer_id
left join profiles s on s.id = f.handled_by;

create or replace function public.dashboard_summary(p_actor uuid, p_days integer default 7)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_actor profiles := require_actor(p_actor, array['Admin']::app_role[]);
  v_tz text := (select timezone from shop_settings where id);
  v_today date := (now() at time zone v_tz)::date;
  v_days integer := least(greatest(coalesce(p_days, 7), 1), 90);
begin
  return jsonb_build_object(
    'date', v_today,
    'sales_today', (select coalesce(sum(case when kind = 'Payment' then amount else -amount end), 0)
                      from payments where state = 'Verified' and (created_at at time zone v_tz)::date = v_today),
    'paid_orders_today', (select count(distinct order_id) from payments
                           where state = 'Verified' and kind = 'Payment' and (created_at at time zone v_tz)::date = v_today),
    'unpaid_total', (select coalesce(sum(greatest(total_amount - amount_paid, 0)), 0) from orders
                      where status not in ('Completed', 'Cancelled')),
    'orders_booked', (select count(*) from orders where status = 'Booked'),
    'orders_in_process', (select count(*) from orders where status in ('Received', 'Washing', 'Drying', 'Folding')),
    'ready_unclaimed', (select count(*) from orders where status = 'Ready for Pickup'),
    'out_for_delivery', (select count(*) from orders where status = 'Out for Delivery'),
    'pending_payments', (select count(*) from payments where state = 'Pending'),
    'refunds_due', (select count(*) from orders where amount_paid > total_amount),
    'low_stock_count', (select count(*) from supplies where is_active and is_low_stock),
    'low_stock', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'stock', stock,
                                                               'reorder_level', reorder_level, 'unit', unit) order by name)
                           from supplies where is_active and is_low_stock), '[]'::jsonb),
    'sales_by_day', (select jsonb_agg(jsonb_build_object('date', d::date, 'total', coalesce(t.total, 0)) order by d)
                     from generate_series(v_today - (v_days - 1), v_today, interval '1 day') d
                     left join (select (created_at at time zone v_tz)::date as day,
                                       sum(case when kind = 'Payment' then amount else -amount end) as total
                                  from payments where state = 'Verified' group by 1) t on t.day = d::date),
    'orders_by_service', coalesce((select jsonb_agg(jsonb_build_object('service', service_name, 'orders', n) order by n desc, service_name)
                                   from (select i.service_name, count(distinct i.order_id) as n
                                           from order_items i join orders o on o.id = i.order_id
                                          where i.kind = 'service' and o.status <> 'Cancelled'
                                            and o.created_at >= now() - interval '30 days'
                                          group by i.service_name) x), '[]'::jsonb),
    'payments_by_method', coalesce((select jsonb_agg(jsonb_build_object('method', method, 'total', total) order by total desc)
                                    from (select method, sum(case when kind = 'Payment' then amount else -amount end) as total
                                            from payments where state = 'Verified' and created_at >= now() - interval '30 days'
                                           group by method) x), '[]'::jsonb),
    'average_rating', (select round(avg(rating)::numeric, 1) from feedback),
    'rating_count', (select count(*) from feedback),
    'recent_activity', coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc)
                                 from (select id, actor_name, actor_role, action, summary, created_at
                                         from activity_logs order by created_at desc limit 8) a), '[]'::jsonb));
end $$;
