-- =============================================================================
-- 57 Commercial Laundry · Migration 5 · Reference data every shop starts with
-- The price list, promo codes and machines from the shop's business rules, and the supply
-- items with their reorder levels and per-load usage. This is configuration, not demo
-- data, so it ships with `supabase db push` to production; the demo users and orders stay
-- in seed.sql.
--   • Opening stock is 0 here: the owner records the first physical count with Restock,
--     which writes a supply transaction and an audit entry.
--   • Fixed service ids keep links (and tests) stable between environments.
--   • Prices, promos and supplies can be changed later from the Admin screens.
-- =============================================================================

insert into public.services (id, name, kind, unit, price, min_qty, description, sort_order) values
  ('b0000000-0000-4000-8000-000000000001', 'Wash-Dry-Fold',            'service', 'kg',    35.00, 5, 'Washed, dried and neatly folded', 1),
  ('b0000000-0000-4000-8000-000000000002', 'Wash-Dry only',            'service', 'kg',    30.00, 5, 'Washed and dried, not folded', 2),
  ('b0000000-0000-4000-8000-000000000003', 'Ironing',                  'service', 'pc',    15.00, 1, 'Pressed per piece', 3),
  ('b0000000-0000-4000-8000-000000000004', 'Comforter / Blanket',      'service', 'pc',   150.00, 1, 'Bulky items, per piece', 4),
  ('b0000000-0000-4000-8000-000000000005', 'Dry clean (barong, gown)', 'service', 'pc',   250.00, 1, 'Delicate and formal wear', 5),
  ('b0000000-0000-4000-8000-000000000006', 'Shoe cleaning',            'service', 'pair', 180.00, 1, 'Deep clean per pair', 6),
  ('b0000000-0000-4000-8000-000000000007', 'Extra fabric conditioner', 'addon',   'order', 20.00, 0, 'Extra scent and softness', 20),
  ('b0000000-0000-4000-8000-000000000008', 'Stain treatment',          'addon',   'order', 30.00, 0, 'Pre-treat visible stains', 21)
on conflict do nothing;

-- weekday: 0 = Sunday … 2 = Tuesday (Asia/Manila calendar)
insert into public.promo_codes (code, kind, value, note, weekday, first_order_only) values
  ('SUKI10',    'percent', 10, '10% off for regulars', null, false),
  ('WELCOME50', 'fixed',   50, '₱50 off first order',  null, true),
  ('TUESDAY20', 'percent', 20, '20% off on slow days', 2,    false)
on conflict do nothing;

insert into public.machines (code, type, capacity_kg) values
  ('W1', 'Washer', 7), ('W2', 'Washer', 7), ('W3', 'Washer', 7), ('W4', 'Washer', 8),
  ('D1', 'Dryer', 7),  ('D2', 'Dryer', 7),  ('D3', 'Dryer', 8)
on conflict do nothing;

-- use_per_load is deducted for every ~7 kg washer load; 0 = not deducted automatically
insert into public.supplies (name, unit, stock, reorder_level, use_per_load, cost_per_unit) values
  ('Liquid detergent',     'L',   0,  10, 0.100,  95.00),
  ('Fabric conditioner',   'L',   0,   8, 0.080, 110.00),
  ('Bleach (color-safe)',  'L',   0,   4, 0.030, 120.00),
  ('Plastic bags (large)', 'pcs', 0, 100, 1.000,   2.50),
  ('Hangers',              'pcs', 0,  50, 0.000,   8.00)
on conflict do nothing;
