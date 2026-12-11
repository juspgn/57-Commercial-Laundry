# 57 Commercial Laundry Engineering Blueprint

This document explains how 57 Commercial Laundry is built and why. Each section links to the code that implements it, so the blueprint and the system cannot drift apart silently: the tests in [TESTING.md](TESTING.md) check every rule listed here.

## 1. Architecture

```mermaid
flowchart LR
  subgraph Phone["Mobile app (Expo, React Native + TS)"]
    UI[Screens per role] --> API_C[API client<br/>timeouts · retries · Idempotency-Key]
    UI --> SB_C[Supabase client<br/>auth session · RLS reads · realtime]
  end
  SB_C -- "sign-in / refresh token" --> AUTH[(Supabase Auth)]
  SB_C -- "realtime: own orders,<br/>notifications, machines" --> PG
  API_C -- "HTTPS + Bearer JWT" --> EXP[Express API<br/>routes → controllers → services]
  EXP -- "verify JWT (JWKS)" --> AUTH
  EXP -- "SQL over pg pool:<br/>select public.rpc(actor, …)" --> PG[(PostgreSQL<br/>tables · RPCs · triggers · RLS)]
  EXP -- "push worker (optional)" --> EXPO[Expo push service] --> FCM[FCM / APNs]
```

| Path | Used for | Protected by |
|---|---|---|
| App → Supabase Auth | sign-up, sign-in, token refresh | Supabase Auth |
| App → Supabase (anon key + user JWT) | reading the user's own rows; realtime updates | **Row-Level Security** on every table ([0004](../supabase/migrations/20261210000004_rls_and_grants.sql)) |
| App → Express API → RPC | **every business write**: orders, weighing, status, payments, stock, prices, roles | JWT check → role check per route → zod validation → `require_actor()` inside the RPC → constraints and triggers |

The design choices behind this:

- **Writes go through the API, and each one is a single RPC call in one transaction.**
  - The RPC locks the rows it changes with `SELECT … FOR UPDATE`.
  - Two staff tapping at the same moment cannot double-assign a washer, oversell stock or credit points twice.
  - The RPCs are executable **only by the database owner / service_role**. A leaked anon key or user token cannot call them directly. Tests IT-S03 and IT-S04 check this.
- **The role always comes from `profiles`, never from the token.**
  - Promoting or demoting someone takes effect on their next request.
  - A forged or edited token claim gains nothing. IT-S01 checks this.
- **Defense in depth.** Every rule is enforced at least twice:
  - In the app, for instant inline feedback.
  - In the API (zod schemas shared with the app, [shared/src/validation.ts](../shared/src/validation.ts)).
  - In the database (RPC checks plus `CHECK` constraints, unique indexes and triggers).
- **Offline demo.** [backend/src/demo-server.ts](../backend/src/demo-server.ts) runs the same API on PGlite (PostgreSQL compiled to WebAssembly) with the same migrations and seed. The defense demo therefore works without internet, and the integration tests run against real PostgreSQL semantics.

## 2. Data model

All money is `numeric(10,2)` in pesos and quantities are `numeric(8,2)`. Timestamps are `timestamptz`, displayed in Asia/Manila.

| Table | Purpose | Key constraints and indexes |
|---|---|---|
| `profiles` | One row per auth user: name, mobile, **role** (Customer / Staff / Admin) | unique mobile; created by the `on_auth_user_created` trigger, always as Customer |
| `addresses` | Saved pickup/delivery addresses (street, barangay, city, landmark) | one default per profile (partial unique index) |
| `services` | Price list: per kg / pc / pair; add-ons per order | `services_addon_unit_chk`; unique active name (case/space-insensitive) |
| `promo_codes` | SUKI10, WELCOME50, TUESDAY20, … (percent/fixed, weekday, first order only, max uses, window) | unique active code; percent ≤ 100; usage ≤ max |
| `orders` | Claim code `LND-0142`, customer snapshot, fulfillment, status, address snapshot, **bill snapshot** (subtotal, promo, points, fee, total, `bill_is_final`), `amount_paid`, generated `payment_status` | `orders_total_math_chk` (total = subtotal − promo − points + fee), `orders_discount_cap_chk`, `orders_address_required_chk`, **`orders_completed_paid_chk`** |
| `order_items` | Service snapshot per order: name, unit price, minimum, estimated and actual qty, billable qty, line total | prices are copied, so later price changes never alter old orders |
| `payments` | Cash / GCash / Maya, Payment or Refund, state Pending → Verified / Rejected | `payments_wallet_fields_chk` (09 + 11 digits; reference 8–13 digits); **unique (method, reference_no)** except rejected |
| `machines` | W1–W4 washers, D1–D3 dryers: Available / In Use / Maintenance, `current_order_id` | In Use ⇔ has an order; **one machine per order** (unique index) |
| `supplies` | Detergent, conditioner, bleach, bags, hangers: stock, reorder level, use per load | `stock ≥ 0`; generated `is_low_stock = stock ≤ reorder_level`; unique active name |
| `supply_transactions` | Every stock movement: initial, restock, deduction, adjustment; with shortfall | **one deduction per (supply, order)** |
| `loyalty_ledger` | Points: earn, redeem, reversal, adjustment | **one earn / one redeem / one reversal per order** |
| `feedback` | 1–5 stars + comment, one per completed order | unique order |
| `notifications` | In-app inbox; `pushed_at` marks push delivery | inbox index on (profile, created_at) |
| `activity_logs` | Audit trail: actor, role, action, entity, summary, details JSON | **append-only** (trigger rejects UPDATE/DELETE) |
| `shop_settings` | Fees, kg per load (7), peso per point (50), redeem block (100 pts = ₱50), time slots, timezone | single row |
| `device_tokens`, `idempotency_keys` | Expo push tokens; API idempotency records | owner-only RLS; API-only |

The schema is split into five migrations under [supabase/migrations](../supabase/migrations); together they are the `schema.sql` deliverable:

- **0001** creates tables and constraints.
- **0002 and 0003** create the business RPCs.
- **0004** sets up RLS and grants.
- **0005** loads the reference data (price list, promos, machines, supply items).

[supabase/seed.sql](../supabase/seed.sql) adds Filipino demo data:

- 8 users and their addresses.
- Orders LND-0131…0163, created **through the real RPCs**, so the demo history obeys every rule and has a full audit trail.

## 3. Business rules and where they are enforced

| Rule | App (instant feedback) | API | Database |
|---|---|---|---|
| Fees: Walk-in ₱0, Pickup & Delivery ₱50, Delivery Only ₱30 | live bill preview | — | `fulfillment_fee()` from `shop_settings` |
| Services, minimum 5 kg for Wash-Dry-Fold and Wash-Dry, ₱20 conditioner add-on | `ServicePicker` shows minimum notes | `orderItemSchema` (qty > 0, ≤ 2 decimals) | `calc_bill()`; whole numbers for pc/pair |
| Estimated vs Confirmed Final Bill | "Estimated Bill" badge until weighed | — | `bill_is_final`; only `record_weight` recomputes |
| Promo codes (SUKI10, WELCOME50 first order, TUESDAY20 on Tuesdays in Manila time) | Apply button → `/orders/quote` | — | `resolve_promo()`; snapshot kept on the order |
| Points: earn 1 per ₱50 on completion; 100 pts = ₱50 off | points chips | integer check | `build_quote` (blocks of 100, balance, cap), earn on Completed **once** (`loyalty_one_earn_key`) |
| E-wallet: number 09 + 11 digits, reference 8–13 digits, unique | live validators | `recordPaymentSchema` | `payments_wallet_fields_chk`, `payments_reference_key` |
| Status flow Booked → Received → Washing → Drying → Folding → Ready for Pickup / Out for Delivery → Completed | only the next valid step is offered | `advanceStatusSchema` | `allowed_next_statuses()` + `orders_status_guard` trigger |
| **No completion while unpaid** | button shows "Pay ₱x" first | — | RPC `UNPAID_BALANCE` / `PAYMENT_PENDING_REVIEW` + `orders_completed_paid_chk` |
| **Machines assigned and freed automatically; no free machine → blocked** | toast shows "on W2" | — | `FOR UPDATE SKIP LOCKED` pick; `NO_WASHER_AVAILABLE` / `NO_DRYER_AVAILABLE` |
| **Supplies deducted per ~7 kg load in the same transaction; low stock = stock ≤ reorder level** | low-stock toast and badges | — | `calc_loads()`, deduction loop, `supply_txn_one_deduction_key`, generated `is_low_stock` |
| **Every change audit-logged** | Activity log screen | — | `log_activity()` in every RPC; append-only trigger |
| No duplicate reference no., promo code, supply or service name | inline field error | 409 with field | partial unique indexes |

## 4. Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> Booked: customer books (estimate)
  [*] --> Received: counter order (weighed, final bill)
  Booked --> Received: weigh → final bill
  Booked --> Cancelled: no verified payment
  Received --> Washing: assign free washer · deduct supplies per load
  Washing --> Drying: free washer · assign free dryer
  Drying --> Folding: free dryer
  Folding --> ReadyForPickup: walk-in
  Folding --> OutForDelivery: pickup & delivery / delivery only
  ReadyForPickup --> Completed: fully paid → earn points once
  OutForDelivery --> Completed: fully paid → earn points once
```

Every transition does four things:

- Writes `activity_logs`.
- Notifies the customer in-app, and by push if a device is registered.
- Returns the updated order plus a `transition` object (`machine`, `freed_machine`, `loads`, `supply_deductions`, `low_stock`, `points_awarded`) that the board turns into a toast.
- Uses an `expected_status` check. If someone else already moved the order, the second tap gets `STALE_STATUS` instead of a double step.

## 5. Implementation guide

### 5.1 Billing calculator (TypeScript ⇄ SQL)

[shared/src/billing.ts](../shared/src/billing.ts) `computeBill()` is used by the app for the live preview. [`calc_bill()`](../supabase/migrations/20261210000002_order_workflow.sql) is the authoritative copy in SQL. Both follow the same steps:

```
billable  = service ? max(qty, min_qty) : qty            (add-ons are flat per order)
line      = round(billable × unit_price, 2)              half-up, per line
subtotal  = Σ line
promo     = percent ? round(subtotal × value / 100, 2) : min(value, subtotal)   (never on the fee)
points    = min(floor(points / 100) × ₱50, subtotal − promo)
total     = subtotal − promo − points + delivery_fee
```

- The TypeScript version works in **integer centavos** (`toHundredths`, `divRoundHalfUp`), so 0.1 + 0.2 problems cannot happen.
- Test IT-P01 runs 500 random orders through both implementations and requires agreement to the centavo, plus every weight from 0 to 60 kg for loads.
- The proposal's worked examples are unit tests:
  - Figure 1: 8 kg WDF + SUKI10 + ₱50 fee = **₱302.00**.
  - Figure 3: 7.5 kg + conditioner, walk-in = **₱282.50**.
- **Weight adjustment:** `record_weight` takes the actual quantities and recomputes the bill from the snapshot.
  - The snapshot is the original unit prices, the promo kind and value, and the points.
  - A price change after booking therefore never surprises the customer.
  - If the customer prepaid more than the final bill, `refund_due` appears and staff record a Refund. If they prepaid less, `balance` appears.

### 5.2 Unpaid-completion guard (three layers)

1. **App:** the board shows **Pay ₱x** next to **Move to Completed**. The confirm dialog says what will happen.
2. **RPC** (`advance_order_status`, Completed branch):
   ```sql
   if v_order.amount_paid < v_order.total_amount then
     raise exception 'UNPAID_BALANCE' using detail = format('%s has an unpaid balance of %s. Record the payment first.', …);
   end if;
   if exists (select 1 from payments where order_id = v_order.id and state = 'Pending') then
     raise exception 'PAYMENT_PENDING_REVIEW' …;
   end if;
   ```
   This runs **after** `select … for update` on the order row, so a payment being recorded concurrently is either fully visible or not at all.
3. **Constraint:** `orders_completed_paid_chk check (status <> 'Completed' or amount_paid >= total_amount)`. Even a hand-written `UPDATE` in the SQL editor cannot complete an unpaid order. IT-R01 tries exactly that.

`amount_paid` counts **verified** payments minus refunds only. A GCash payment waiting for staff to check the shop's GCash history does not count until verified.

### 5.3 Machine assignment

```sql
select * into v_machine from machines
 where type = 'Washer' and status = 'Available'
 order by code for update skip locked limit 1;       -- W1 first, never a machine another tx is taking
if not found then raise exception 'NO_WASHER_AVAILABLE' …;
update machines set status = 'In Use', current_order_id = v_order.id where id = v_machine.id;
```

- **Drying** frees the washer and takes a dryer the same way. **Folding** frees the dryer.
- Admins can switch a machine to Maintenance, but never while it is In Use (`MACHINE_IN_USE`).
- Guarantees:
  - `machines_in_use_order_chk`: In Use ⇔ has an order.
  - `machines_one_per_order_key`: an order holds at most one machine.
  - IT-R02 tests the case where no machine is free.
  - `concurrency.pg.test.ts` races two staff for the last washer; exactly one wins.

### 5.4 Load-based supply deduction

When an order moves to **Washing**, in the same transaction:

```
kg    = Σ (actual_qty ?? estimated_qty) of kg-priced services
loads = max(1, ceil(kg / shop_settings.kg_per_load))        -- 7 kg per load
for each active supply with use_per_load > 0, locked in id order (no deadlocks):
    need      = round(use_per_load × loads, 3)
    new_stock = max(stock − need, 0);   shortfall = max(need − stock, 0)
    insert supply_transactions(kind 'deduction', qty_change, stock_after, shortfall, order)
    if new_stock ≤ reorder_level → add to low_stock (returned to the app + audit 'supply.low_stock')
```

- Stock never goes negative. A shortage is recorded as `shortfall` instead of blocking the wash, because the laundry is already in the machine.
- `supply_txn_one_deduction_key` makes a retried request unable to deduct twice.
- The TypeScript mirror is `computeLoads()`, `supplyNeeded()`, `deductStock()` and `isLowStock()` (tests UT-L01…L04, UT-S01).

### 5.5 Audit logger

`log_activity(actor, action, entity_type, entity_label, summary, details)` is called by every RPC that changes data.

- **Actions:**
  - Orders: `order.created`, `order.weighed`, `order.status_changed`, `order.cancelled`.
  - Payments: `payment.recorded`, `payment.submitted`, `payment.verified`, `payment.rejected`, `payment.refunded`.
  - Catalog: `price.changed`, `service.created`, `service.updated`, `service.removed`, `promo.created`, `promo.removed`.
  - Supplies: `supply.created`, `supply.updated`, `supply.removed`, `supply.restocked`, `supply.low_stock`.
  - Machines and people: `machine.status_changed`, `user.role_changed`, `profile.updated`, `feedback.submitted`.
- **Not logged:** a user's own saved addresses, notification read receipts and push device tokens. These are personal settings with no effect on orders, money or stock.
- Each row stores the actor's **name and role at that moment**, a readable sentence such as "Ramon Bautista moved LND-0160 from Received to Washing", and structured `details`, for example the before and after values and the supply deductions.
- `activity_logs_immutable` rejects UPDATE and DELETE for everyone (IT-A01).
- Admins read the log in **Manage → Activity log** (filter by entity, search, cursor paging); the dashboard shows the latest entries.

### 5.6 Idempotency and retries

Mobile data drops and double taps are normal, so every write is safe to repeat.

- The app sends `Idempotency-Key: <uuid>` on POST, PATCH and DELETE. It **reuses the same key** when retrying the same action ([mobile/src/lib/api.ts](../mobile/src/lib/api.ts), `useIdempotentKey`).
- `mutate()` in [backend/src/http.ts](../backend/src/http.ts) records the key **in the same database transaction** as the write.
  - A retry of a committed request replays the stored response (`Idempotent-Replayed: true`).
  - A concurrent duplicate waits on the key's unique index, then replays.
  - A key reused with a different body → `IDEMPOTENCY_KEY_REUSED`.
  - A business error rolls back the key too, so the user can correct and retry (IT-I01).
- Unique indexes are the last line of defense: reference numbers, one deduction, one earn per order.

### 5.7 Mobile app structure

```
mobile/src
├─ App.tsx                     providers: SafeArea → Auth → Dialogs → Navigation
├─ navigation/RootNavigator    signed-out stack (Sign in, Create account, Track) | role tabs + shared stack
├─ lib/
│  ├─ api.ts                   fetch wrapper: Bearer token, X-Request-Id, Idempotency-Key, 15 s timeout,
│  │                           2 retries with exponential backoff + jitter (network, 408, 429, 5xx), Retry-After
│  ├─ auth.tsx                 session (Supabase or demo), profile (role from /me), offline state
│  ├─ hooks.ts                 useQuery (focus refresh, polling, stale-response guard), useAction (no double submit)
│  ├─ supabase.ts              client + useRealtime(table, filter) for live updates
│  ├─ push(.native).ts         Expo push registration, tap → order screen
│  └─ catalog.ts               cached settings + price list
├─ components/
│  ├─ ui.tsx                   ScreenContainer / FormScreen (SafeArea + KeyboardAvoidingView + scroll-to-focused),
│  │                           StickyActionBar, PrimaryButton (≥ 48 pt, press-scale), InputField + useInputChain
│  │                           (Next/Done chaining), ChoiceCard, MenuCard, badges with text + icon, Empty/Error states
│  ├─ motion.tsx               Reanimated presets (180–320 ms): PressableScale, AnimatedStepWrapper, ProgressBar,
│  │                           GrowBar/GrowColumn charts, Skeleton loaders
│  ├─ dialogs.tsx              animated confirm dialog, toast, keyboard-safe BottomSheet
│  ├─ order.tsx                OrderCard, BillCard + AnimatedAmount, StatusTimeline, ClaimCode QR
│  ├─ ServicePicker.tsx        services with minimum notes and quantity inputs (Book, Counter)
│  └─ DemoRolePicker.tsx       one-tap demo accounts (demo mode only)
└─ screens/
   ├─ auth/       SignIn, SignUp, Track (claim code + last 4 digits, no login)
   ├─ customer/   Home (Track tab), Book (3 animated steps), OrderHistory, Rewards, Feedback
   ├─ orders/     OrderDetail (role-aware actions), RecordPayment
   ├─ staff/      Board, Desk (New walk-in | To weigh), Counter, Weigh, Payments (verify), Machines & supplies, Scan (QR)
   ├─ admin/      Dashboard, Insights, Manage, Pricing, Service/Promo/Supply forms, Customers, Feedback, Activity log, Users
   └─ account/    Account, Address form, Notifications
```

| Role | Bottom tabs |
|---|---|
| Customer | Track · Book · Account |
| Staff | Orders · New / Weigh · Shop (machines and supplies) |
| Admin | Dashboard · Orders · Manage · Insights |

Staff and Admin open their profile from the header. Stacked screens slide in from the right and support swipe-back; booking steps slide horizontally.

**State:**

- Each screen owns its server data through `useQuery`. It refreshes on focus and polls while visible (15–30 s). Realtime refreshes it instantly when Supabase is configured.
- No global store is needed. The server is the source of truth, and every write returns the full updated order.

**UX rules built in:**

- Touch targets ≥ 48 pt.
- Status and payment badges use **text + icon + color**, never color alone.
- `decimal-pad` for kg and pesos; `phone-pad` for mobile numbers.
- Confirmation dialogs before money, completion, cancellation, role and price changes.
- Inline validation as you type.
- Estimated vs Confirmed Final Bill labels.
- Claim code shown large with a QR code.
- Status timeline.
- Every list has skeleton-loading, empty and error/offline states.
- The keyboard never covers inputs, sticky action bars or sheets (checklist: [TESTING.md § 5.1](TESTING.md#51-keyboard-safety)).
- Motion stays within 180–320 ms and is skipped when the phone's Reduce-motion setting is on.
