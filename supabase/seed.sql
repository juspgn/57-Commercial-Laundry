-- =============================================================================
-- 57 Commercial Laundry · Demo seed (runs after migrations on `supabase db reset`; see docs/OPERATIONS.md)
-- NEVER load this into production: it creates accounts with a published password.
-- Orders are created by calling the REAL RPCs (create → weigh → wash → dry → pay →
-- complete → rate), so every sample record obeys the business rules, produces audit
-- entries and notifications, and moves machines/supplies exactly like production.
-- Demo password for every account: LabaHub#2026   (local/demo only — never production)
-- =============================================================================

-- ---------- Auth users (local Supabase). Profiles are created by on_auth_user_created.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
       extensions.crypt('LabaHub#2026', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('full_name', u.full_name, 'mobile', u.mobile),
       now() - interval '60 days', now(), '', '', '', ''
from (values
  ('a0000000-0000-4000-8000-000000000001', 'owner@labahub.test',      'Teresa Robles',   '09171110001'),
  ('a0000000-0000-4000-8000-000000000002', 'ramon@labahub.test',      'Ramon Bautista',  '09181110002'),
  ('a0000000-0000-4000-8000-000000000003', 'liza@labahub.test',       'Liza Mendoza',    '09191110003'),
  ('a0000000-0000-4000-8000-000000000011', 'maria.santos@labahub.test','Maria Santos',   '09171234567'),
  ('a0000000-0000-4000-8000-000000000012', 'jose.reyes@labahub.test', 'Jose Reyes',      '09285550198'),
  ('a0000000-0000-4000-8000-000000000013', 'ana.delacruz@labahub.test','Ana Dela Cruz',  '09952228810'),
  ('a0000000-0000-4000-8000-000000000014', 'mark.v@labahub.test',     'Mark Villanueva', '09067773321'),
  ('a0000000-0000-4000-8000-000000000015', 'juan.dc@labahub.test',    'Juan Dela Cruz',  '09175551234')
) as u (id, email, full_name, mobile);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now()
from auth.users u where u.email like '%@labahub.test';

update public.profiles set role = 'Admin' where id = 'a0000000-0000-4000-8000-000000000001';
update public.profiles set role = 'Staff' where id in ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

insert into public.addresses (profile_id, label, house_street, barangay, city, landmark, is_default) values
  ('a0000000-0000-4000-8000-000000000011', 'Home', '12 Rizal St.',            'Brgy. San Isidro', 'Antipolo City', 'tapat ng sari-sari store', true),
  ('a0000000-0000-4000-8000-000000000012', 'Home', 'Blk 4 Lot 9 Sampaguita St.', 'Brgy. San Roque', 'Antipolo City', null, true),
  ('a0000000-0000-4000-8000-000000000013', 'Home', '88 Sumulong Hwy.',        'Brgy. San Isidro', 'Antipolo City', 'beside the bakery', true),
  ('a0000000-0000-4000-8000-000000000014', 'Condo', 'Unit 5B, 21 Marcos Hwy.', 'Brgy. Mayamot',  'Antipolo City', 'lobby guard', true),
  ('a0000000-0000-4000-8000-000000000015', 'Home', '45 Mabini St.',           'Brgy. Poblacion', 'Antipolo City', 'near the chapel', true);

-- ---------- Catalog ------------------------------------------------------------------------
-- Services, promo codes, machines and supply items come from migration 5 (reference data).
-- Demo opening inventory count, recorded by the owner (a real shop enters its own count
-- with Restock on day one):
update public.supplies s set stock = c.stock
from (values ('Liquid detergent', 20.000), ('Fabric conditioner', 7.000), ('Bleach (color-safe)', 9.500),
             ('Plastic bags (large)', 160), ('Hangers', 35)) as c (name, stock)
where s.name = c.name;
insert into public.supply_transactions (supply_id, kind, qty_change, stock_after, actor_id, note)
select id, 'initial', stock, stock, 'a0000000-0000-4000-8000-000000000001', 'Opening inventory count'
from public.supplies where stock > 0;

-- Opening loyalty balances carried over from the shop's paper loyalty cards
insert into public.loyalty_ledger (profile_id, kind, points, note, created_by) values
  ('a0000000-0000-4000-8000-000000000011', 'adjustment', 100, 'Opening balance from paper loyalty card', 'a0000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000012', 'adjustment',  20, 'Opening balance from paper loyalty card', 'a0000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000013', 'adjustment', 180, 'Opening balance from paper loyalty card', 'a0000000-0000-4000-8000-000000000001');

-- ---------- Orders through the real workflow ------------------------------------------------
create function pg_temp.seed_order(
  p_code integer, p_actor uuid, p_input jsonb, p_target public.order_status,
  p_days integer, p_hours integer,
  p_weigh jsonb default '{}'::jsonb,        -- {"Wash-Dry-Fold": 8.4} actual qty by service name
  p_pay_method public.payment_method default null, p_pay_ref text default null,
  p_staff uuid default 'a0000000-0000-4000-8000-000000000002',
  p_rating integer default null, p_comment text default null)
returns uuid language plpgsql as $$
declare
  v jsonb; v_id uuid; v_order public.orders; v_step public.order_status; v_pid uuid;
  v_at timestamptz := now() - make_interval(days => p_days, hours => p_hours);
  v_path public.order_status[];
begin
  perform setval('public.claim_code_seq', p_code - 1, true);
  v := public.create_order(p_actor, p_input);
  v_id := (v ->> 'id')::uuid;

  if p_target = 'Cancelled' then
    perform public.cancel_order(p_actor, v_id, 'Rescheduled by customer');
  else
    if v ->> 'status' = 'Booked' and p_target <> 'Booked' then
      perform public.record_weight(p_staff, v_id,
        (select jsonb_agg(jsonb_build_object('item_id', i.id,
                  'actual_qty', coalesce((p_weigh ->> i.service_name)::numeric, i.estimated_qty)))
           from public.order_items i where i.order_id = v_id and i.kind = 'service'));
    end if;
    select * into v_order from public.orders where id = v_id;
    v_path := array['Washing', 'Drying', 'Folding',
                    case when v_order.fulfillment = 'Walk-in' then 'Ready for Pickup' else 'Out for Delivery' end,
                    'Completed']::public.order_status[];
    if p_target not in ('Booked', 'Received') then
      foreach v_step in array v_path loop
        if v_step = 'Completed' then
          for v_pid in select id from public.payments where order_id = v_id and state = 'Pending' loop
            perform public.review_payment(p_staff, v_pid, true, 'Reference matched in GCash/Maya app');
          end loop;
          select * into v_order from public.orders where id = v_id;
          if v_order.amount_paid < v_order.total_amount and p_pay_method is not null then
            perform public.record_payment(p_staff, v_id, p_pay_method, v_order.total_amount - v_order.amount_paid,
                                          case when p_pay_method <> 'Cash' then v_order.customer_mobile end, p_pay_ref);
          end if;
        end if;
        perform public.advance_order_status(p_staff, v_id, v_step);
        exit when v_step = p_target;
      end loop;
    end if;
    if p_target <> 'Completed' and p_pay_method is not null then
      select * into v_order from public.orders where id = v_id;
      perform public.record_payment(p_staff, v_id, p_pay_method, v_order.total_amount - v_order.amount_paid,
                                    case when p_pay_method <> 'Cash' then v_order.customer_mobile end, p_pay_ref);
    end if;
    if p_rating is not null then   -- ratings always come from the order's customer
      perform public.submit_feedback((select customer_id from public.orders where id = v_id), v_id, p_rating, p_comment);
    end if;
  end if;

  -- Backdate everything this order touched so charts and history look like real use
  update public.orders set created_at = v_at, updated_at = v_at + interval '5 hours',
         received_at = case when received_at is not null then v_at + interval '20 minutes' end,
         completed_at = case when completed_at is not null then v_at + interval '1 day 2 hours' end,
         cancelled_at = case when cancelled_at is not null then v_at + interval '2 hours' end,
         schedule_date = case when schedule_date is not null then (v_at at time zone 'Asia/Manila')::date end
   where id = v_id;
  update public.payments set created_at = v_at + interval '30 minutes',
         verified_at = case when verified_at is not null then v_at + interval '40 minutes' end where order_id = v_id;
  update public.loyalty_ledger set created_at = v_at + interval '1 day 2 hours' where order_id = v_id;
  update public.feedback set created_at = v_at + interval '1 day 5 hours' where order_id = v_id;
  update public.notifications set created_at = v_at + interval '1 hour', read_at = case when p_days > 0 then v_at + interval '2 hours' end where order_id = v_id;
  update public.supply_transactions set created_at = v_at + interval '1 hour' where order_id = v_id;
  update public.activity_logs set created_at = v_at + interval '1 hour' where entity_id = v ->> 'claim_code';
  return v_id;
end $$;

alter table public.activity_logs disable trigger activity_logs_immutable;   -- only to backdate seed rows

do $$
declare
  ramon uuid := 'a0000000-0000-4000-8000-000000000002';
  liza  uuid := 'a0000000-0000-4000-8000-000000000003';
  maria uuid := 'a0000000-0000-4000-8000-000000000011';
  jose  uuid := 'a0000000-0000-4000-8000-000000000012';
  ana   uuid := 'a0000000-0000-4000-8000-000000000013';
  mark  uuid := 'a0000000-0000-4000-8000-000000000014';
  juan  uuid := 'a0000000-0000-4000-8000-000000000015';
  wdf   text := 'b0000000-0000-4000-8000-000000000001';
  wdo   text := 'b0000000-0000-4000-8000-000000000002';
  iron  text := 'b0000000-0000-4000-8000-000000000003';
  comf  text := 'b0000000-0000-4000-8000-000000000004';
  dry   text := 'b0000000-0000-4000-8000-000000000005';
  shoe  text := 'b0000000-0000-4000-8000-000000000006';
  fcon  text := 'b0000000-0000-4000-8000-000000000007';
  today text := ((now() at time zone 'Asia/Manila')::date)::text;
  ana_addr  jsonb := '{"house_street":"88 Sumulong Hwy.","barangay":"Brgy. San Isidro","city":"Antipolo City","landmark":"beside the bakery"}';
  jose_addr jsonb := '{"house_street":"Blk 4 Lot 9 Sampaguita St.","barangay":"Brgy. San Roque","city":"Antipolo City"}';
  mark_addr jsonb := '{"house_street":"Unit 5B, 21 Marcos Hwy.","barangay":"Brgy. Mayamot","city":"Antipolo City","landmark":"lobby guard"}';
  maria_addr jsonb := '{"house_street":"12 Rizal St.","barangay":"Brgy. San Isidro","city":"Antipolo City"}';
begin
  -- ===== History: completed (most of them rated) =====
  perform pg_temp.seed_order(131, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09285550198',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 6))),
          'Completed', 9, 3, p_pay_method => 'Cash', p_rating => 4, p_comment => 'Fast service, thank you!');
  perform pg_temp.seed_order(134, ana, jsonb_build_object('fulfillment','Pickup & Delivery','address', ana_addr,
            'schedule_date', today, 'time_slot', '8–10 AM', 'promo_code', 'SUKI10', 'payment_method', 'GCash',
            'items', jsonb_build_array(jsonb_build_object('service_id', comf, 'qty', 2)),
            'payment', jsonb_build_object('method','GCash','wallet_number','09952228810','reference_no','5012345678001','amount', 320)),
          'Completed', 8, 5, p_staff => liza, p_rating => 5, p_comment => 'Mabango at maayos ang tiklop.');
  perform pg_temp.seed_order(136, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09952228810',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 7.5), jsonb_build_object('service_id', fcon))),
          'Completed', 7, 4, p_pay_method => 'Cash', p_rating => 4, p_comment => 'Fast service, thank you!');
  perform pg_temp.seed_order(139, liza, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09285550198',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdo, 'qty', 8))),
          'Completed', 6, 6, p_pay_method => 'Maya', p_pay_ref => '7712345678', p_staff => liza,
          p_rating => 5, p_comment => 'Mabango at maayos ang tiklop.');
  perform pg_temp.seed_order(142, maria, jsonb_build_object('fulfillment','Delivery Only','address', maria_addr,
            'promo_code', 'SUKI10', 'payment_method', 'GCash',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 5), jsonb_build_object('service_id', iron, 'qty', 10)),
            'payment', jsonb_build_object('method','GCash','wallet_number','09171234567','reference_no','5012345678002','amount', 322.50)),
          'Completed', 5, 2, p_rating => 4, p_comment => 'Fast service, thank you!');
  perform pg_temp.seed_order(145, mark, jsonb_build_object('fulfillment','Pickup & Delivery','address', mark_addr,
            'schedule_date', today, 'time_slot', '1–3 PM', 'promo_code', 'WELCOME50',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 6))),
          'Completed', 4, 7, p_pay_method => 'Cash', p_rating => 4, p_comment => 'Sulit! Babalik ulit.');
  perform pg_temp.seed_order(148, liza, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09285550198',
            'items', jsonb_build_array(jsonb_build_object('service_id', shoe, 'qty', 2))),
          'Completed', 3, 5, p_pay_method => 'Cash', p_staff => liza, p_rating => 5, p_comment => 'Mabango at maayos ang tiklop.');
  perform pg_temp.seed_order(149, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09952228810',
            'items', jsonb_build_array(jsonb_build_object('service_id', dry, 'qty', 1))),
          'Completed', 2, 6, p_pay_method => 'GCash', p_pay_ref => '5012345678003', p_rating => 4, p_comment => 'Fast service, thank you!');
  perform pg_temp.seed_order(150, mark, jsonb_build_object('fulfillment','Pickup & Delivery','address', mark_addr,
            'schedule_date', today, 'time_slot', '3–5 PM',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 5))),
          'Cancelled', 2, 3);
  perform pg_temp.seed_order(152, ana, jsonb_build_object('fulfillment','Pickup & Delivery','address', ana_addr,
            'schedule_date', today, 'time_slot', '10 AM–12 NN', 'points_to_redeem', 100,
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 9))),
          'Completed', 1, 9, p_weigh => '{"Wash-Dry-Fold": 9.4}', p_pay_method => 'Maya', p_pay_ref => '8812345678',
          p_staff => liza, p_rating => 5, p_comment => 'Mabango at maayos ang tiklop.');
  perform pg_temp.seed_order(153, ramon, jsonb_build_object('fulfillment','Walk-in','customer_name','Carmen Lopez',
            'customer_mobile','09223334455', 'items', jsonb_build_array(jsonb_build_object('service_id', iron, 'qty', 12))),
          'Completed', 1, 6, p_pay_method => 'Cash');
  perform pg_temp.seed_order(154, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09285550198',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 5))),
          'Completed', 0, 5, p_pay_method => 'Cash', p_rating => 4, p_comment => 'Fast service, thank you!');

  -- ===== Active board =====
  perform pg_temp.seed_order(155, liza, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09952228810',
            'items', jsonb_build_array(jsonb_build_object('service_id', comf, 'qty', 2), jsonb_build_object('service_id', fcon))),
          'Ready for Pickup', 2, 2, p_staff => liza);
  perform pg_temp.seed_order(157, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09171234567',
            'items', jsonb_build_array(jsonb_build_object('service_id', iron, 'qty', 10), jsonb_build_object('service_id', fcon))),
          'Ready for Pickup', 1, 3);
  perform pg_temp.seed_order(159, jose, jsonb_build_object('fulfillment','Delivery Only','address', jose_addr,
            'items', jsonb_build_array(jsonb_build_object('service_id', dry, 'qty', 1), jsonb_build_object('service_id', fcon))),
          'Out for Delivery', 1, 2);
  perform pg_temp.seed_order(160, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09171234567',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 7))),
          'Received', 0, 3, p_pay_method => 'Cash');
  perform pg_temp.seed_order(161, ramon, jsonb_build_object('fulfillment','Walk-in','customer_mobile','09285550198',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 6), jsonb_build_object('service_id', fcon))),
          'Washing', 0, 2);
  perform pg_temp.seed_order(162, ana, jsonb_build_object('fulfillment','Delivery Only','address', ana_addr,
            'items', jsonb_build_array(jsonb_build_object('service_id', comf, 'qty', 2))),
          'Drying', 0, 4, p_pay_method => 'Cash', p_staff => liza);
  perform pg_temp.seed_order(163, juan, jsonb_build_object('fulfillment','Pickup & Delivery','address_id',
            (select id from public.addresses where profile_id = juan), 'schedule_date', today, 'time_slot', '8–10 AM',
            'promo_code', 'SUKI10', 'payment_method', 'GCash',
            'items', jsonb_build_array(jsonb_build_object('service_id', wdf, 'qty', 8)),
            'payment', jsonb_build_object('method','GCash','wallet_number','09175551234','reference_no','1012345678901','amount', 302)),
          'Booked', 0, 1);

  -- Washer W3 is under repair (shows the Maintenance state and the "no free machine" rule)
  perform public.set_machine_status('a0000000-0000-4000-8000-000000000001',
    (select id from public.machines where code = 'W3'), 'Maintenance', 'Drain pump replacement');
end $$;

alter table public.activity_logs enable trigger activity_logs_immutable;
select setval('public.claim_code_seq', 163, true);    -- next order → LND-0164
