# 57 Commercial Laundry REST API and RPC contract

Base URL: `https://<api-host>/api/v1` (local: `http://localhost:4000/api/v1`).
Source of truth:
- Routes: [backend/src/app.ts](../backend/src/app.ts), [backend/src/routes.ts](../backend/src/routes.ts) and [orders.routes.ts](../backend/src/modules/orders/orders.routes.ts).
- Request schemas: [shared/src/validation.ts](../shared/src/validation.ts). The app uses the same schemas.
- Error codes: [shared/src/errors.ts](../shared/src/errors.ts).

## 1. Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <access token>`, either a Supabase Auth JWT or, in demo mode only, a demo token. The **role is read from `profiles` on every request**; token claims are never trusted for authorization. |
| Success body | `{ "data": … }`. Lists with paging use `{ "data": [...], "next_cursor": "…" \| null }`. |
| Error body | `{ "error": { "code": "UNPAID_BALANCE", "message": "LND-0155 has an unpaid balance of ₱320.00. Record the payment first.", "fields": { "reference_no": "…" }, "request_id": "…" } }`. `message` is safe to show to users; `fields` maps form fields to messages. |
| Idempotency | Every POST, PATCH and DELETE accepts `Idempotency-Key: <8–100 chars [A-Za-z0-9_-]>`; the app always sends one. Same key and same body → the original response is replayed with header `Idempotent-Replayed: true`. Same key with a different body → `422 IDEMPOTENCY_KEY_REUSED`. On a business error nothing is stored, so the same key can be retried. |
| Tracing | Send `X-Request-Id` (UUID) or the server makes one. It is echoed in the response header and in `error.request_id`, and it appears in the logs. |
| Concurrency | Status changes accept `expected_status`. If the order moved meanwhile → `409 STALE_STATUS`. |
| Rate limits | 300 requests/min per IP across `/api/v1` (`RATE_LIMIT_PER_MINUTE`). `/track/:code`, `/auth/demo-login` and `/auth/demo-signup` allow 20/min. Excess → `429 RATE_LIMITED`. |
| Money and quantities | JSON numbers in pesos, at most 2 decimals; kg at most 2 decimals; pc/pair whole numbers. |
| Time | ISO-8601 UTC in responses; business dates (`schedule_date`, promo weekdays, "today") use Asia/Manila. |
| Pagination | `limit` (default 30, max 100) and `cursor` from the previous `next_cursor`. |

## 2. Endpoints and role access

✅ allowed · 🔒 own records only · — refused (`403 FORBIDDEN`; another customer's order looks like `404`).

| Method & path | Public | Customer | Staff | Admin | Notes |
|---|:-:|:-:|:-:|:-:|---|
| `GET /health` | ✅ | ✅ | ✅ | ✅ | liveness + DB check |
| `GET /settings` | ✅ | ✅ | ✅ | ✅ | fees, kg/load, points rules, time slots |
| `GET /services` | ✅ | ✅ | ✅ | ✅ | active price list (`?all=true` for Admin) |
| `GET /track/:code?last4=` | ✅ | ✅ | ✅ | ✅ | claim-code tracking without login; hides name, phone, street |
| `POST /auth/demo-login`, `POST /auth/demo-signup`, `GET /auth/demo-accounts` | ✅ | | | | **only when `AUTH_MODE=demo`** (refused in production) |
| `GET /me`, `PATCH /me` | | ✅ | ✅ | ✅ | profile, role, points balance, saved addresses |
| `POST/PATCH/DELETE /me/addresses[/:id]` | | ✅ | ✅ | ✅ | max 10; one default |
| `GET /me/points` | | ✅ | ✅ | ✅ | balance + last 50 ledger entries |
| `GET /me/notifications`, `POST /me/notifications/read` | | ✅ | ✅ | ✅ | `{ ids?: uuid[], all?: true }` |
| `POST /me/devices`, `DELETE /me/devices/:token` | | ✅ | ✅ | ✅ | Expo push token registration |
| `POST /orders/quote` | | ✅ | ✅ | ✅ | bill preview; validates promo and points; writes nothing |
| `POST /orders` | | ✅ (booking) | ✅ (counter) | ✅ | see §3.2 / §3.3 |
| `GET /orders` | | 🔒 | ✅ | ✅ | `?status=Washing,Drying&q=&sort=oldest\|newest&limit=&cursor=` |
| `GET /orders/:id`, `GET /orders/by-code/:code` | | 🔒 | ✅ | ✅ | full order (items, payments, machine, feedback, `next_statuses`) |
| `POST /orders/:id/cancel` | | 🔒 Booked, no payment | ✅ Booked | ✅ | returns redeemed points |
| `POST /orders/:id/payments` | | 🔒 GCash/Maya → *Pending* | ✅ any → *Verified* | ✅ | refunds: `kind: "Refund"` (staff) |
| `POST /orders/:id/feedback` | | 🔒 Completed, once | — | — | 1–5 stars + comment |
| `POST /orders/:id/weigh` | | — | ✅ | ✅ | actual quantities → final bill |
| `POST /orders/:id/status` | | — | ✅ | ✅ | next step only; `Cancelled` routes to cancel |
| `GET /payments/pending`, `POST /payments/:id/review` | | — | ✅ | ✅ | verify / reject e-wallet payments |
| `GET /machines`, `GET /supplies`, `GET /supplies/:id/transactions` | | — | ✅ | ✅ | |
| `POST /supplies/:id/restock` | | — | ✅ | ✅ | |
| `GET /customers/lookup?mobile=` | | — | ✅ | ✅ | counter lookup (`null` if not registered) |
| `GET /promos` | | — | ✅ | ✅ | customers validate codes via `/orders/quote` instead |
| `PATCH /machines/:id/status` | | — | — | ✅ | Available ⇄ Maintenance (never while In Use) |
| `POST /supplies`, `PATCH /supplies/:id`, `DELETE /supplies/:id` | | — | — | ✅ | stock edits are logged as adjustments |
| `GET /admin/services`, `POST /services`, `PATCH /services/:id`, `DELETE /services/:id` | | — | — | ✅ | price changes affect **new** orders only |
| `POST /promos`, `DELETE /promos/:id` | | — | — | ✅ | |
| `GET /admin/dashboard?days=7` | | — | — | ✅ | |
| `GET /admin/customers[/:id]`, `GET /admin/feedback` | | — | — | ✅ | |
| `GET /admin/activity-logs` | | — | — | ✅ | `?entity=&action=&q=&limit=&cursor=` |
| `GET /admin/users?role=`, `PATCH /admin/users/:id/role` | | — | — | ✅ | cannot change own role |

## 3. Examples

### 3.1 Bill preview: `POST /orders/quote`

```http
POST /api/v1/orders/quote
Authorization: Bearer <customer token>
Content-Type: application/json

{
  "fulfillment": "Pickup & Delivery",
  "items": [
    { "service_id": "b0000000-0000-4000-8000-000000000001", "qty": 7.5 },
    { "service_id": "b0000000-0000-4000-8000-000000000007" }
  ],
  "promo_code": "suki10",
  "points_to_redeem": 0
}
```

```json
{
  "data": {
    "lines": [
      { "service_name": "Wash-Dry-Fold", "kind": "service", "unit": "kg", "unit_price": 35, "min_qty": 5,
        "qty": 7.5, "billable_qty": 7.5, "line_total": 262.5, "service_id": "b0000000-…-000000000001" },
      { "service_name": "Extra fabric conditioner", "kind": "addon", "unit": "order", "unit_price": 20, "min_qty": 0,
        "qty": 1, "billable_qty": 1, "line_total": 20, "service_id": "b0000000-…-000000000007" }
    ],
    "bill": { "items_subtotal": 282.5, "promo_discount": 28.25, "points_discount": 0, "points_capped": false,
              "delivery_fee": 50, "total": 304.25 },
    "promo": { "code": "SUKI10", "kind": "percent", "value": 10, "note": "10% off for regulars", "id": "…" },
    "points_balance": 0
  }
}
```

Errors:
- `422 PROMO_INVALID`, `PROMO_WRONG_DAY`, `PROMO_FIRST_ORDER_ONLY`, `PROMO_USED_UP`, `PROMO_EXPIRED`, `PROMO_MIN_SUBTOTAL`
- `422 INVALID_POINTS` (points not in blocks of 100)
- `409 INSUFFICIENT_POINTS`
- `422 VALIDATION_ERROR` (qty missing, more than 2 decimals, non-whole pieces, add-on without a service)

### 3.2 Customer booking: `POST /orders` → status **Booked**, estimated bill

```http
POST /api/v1/orders
Authorization: Bearer <customer token>
Idempotency-Key: 6f1c7a52-6a0e-4b8e-9d47-1f3f0f2b9c11

{
  "fulfillment": "Pickup & Delivery",
  "items": [{ "service_id": "b0000000-0000-4000-8000-000000000001", "qty": 8 }],
  "address_id": "…",                       // or "address": { "house_street", "barangay", "city", "landmark" } + "save_address": true
  "schedule_date": "2026-12-11",           // today … today + 30 (Asia/Manila); required for Pickup & Delivery
  "time_slot": "10 AM–12 NN",              // one of shop_settings.time_slots
  "promo_code": "SUKI10",
  "payment_method": "GCash",               // preference; paying happens after weighing
  "notes": "Separate the whites"
}
```

`201 Created`. The response is the full order document, the same shape as `GET /orders/:id`:

```json
{
  "data": {
    "id": "8fd15c0e-…", "claim_code": "LND-0164", "status": "Booked", "channel": "app",
    "fulfillment": "Pickup & Delivery", "customer_name": "Juan Dela Cruz", "customer_mobile": "09175551234",
    "addr_house_street": "45 Mabini St.", "addr_barangay": "Brgy. Poblacion", "addr_city": "Antipolo City",
    "schedule_date": "2026-12-11", "time_slot": "10 AM–12 NN",
    "items_subtotal": 280, "promo_code": "SUKI10", "promo_discount": 28, "points_redeemed": 0, "points_discount": 0,
    "delivery_fee": 50, "total_amount": 302, "estimated_total": 302, "bill_is_final": false,
    "amount_paid": 0, "payment_status": "Unpaid", "balance": 302, "refund_due": 0,
    "items": [{ "id": "…", "service_name": "Wash-Dry-Fold", "unit": "kg", "unit_price": 35, "min_qty": 5,
                "estimated_qty": 8, "actual_qty": null, "billable_qty": 8, "line_total": 280 }],
    "payments": [], "machine": null, "feedback": null,
    "next_statuses": ["Received", "Cancelled"]
  }
}
```

Errors:
- `422 ADDRESS_REQUIRED` (pickup or delivery without street, barangay and city).
- `422 VALIDATION_ERROR` (date outside today…+30, unknown time slot, …).
- Any promo or points error from §3.1.

### 3.3 Counter order (Staff): `POST /orders` → status **Received**, final bill

```json
{
  "fulfillment": "Walk-in",
  "customer_mobile": "0917 555 1234",          // links a registered customer (points); else a guest walk-in
  "customer_name": "Juan Dela Cruz",
  "items": [{ "service_id": "b0000000-0000-4000-8000-000000000001", "qty": 4 }],
  "payment_method": "Cash"
}
```

The laundry is weighed at the counter, so the bill is final immediately. For example, 4 kg is billed as the **5 kg minimum** = ₱175.00. A GCash or Maya payment can be included as `"payment": { "method", "wallet_number", "reference_no", "amount" }`. Cash is recorded afterwards with §3.6.

### 3.4 Weigh and confirm the final bill: `POST /orders/:id/weigh` (Staff)

```json
{ "items": [{ "item_id": "…", "actual_qty": 9.2 }] }
```

The order is repriced from its **own snapshot** (unit price, minimum, promo, points), so later price-list changes do not affect it. A Booked order moves to **Received**. In the example the customer had prepaid ₱302.00 by GCash:

```json
{ "data": { "status": "Received", "bill_is_final": true, "estimated_total": 302, "items_subtotal": 322,
            "promo_discount": 32.2, "delivery_fee": 50, "total_amount": 339.8,
            "amount_paid": 302, "payment_status": "Partial", "balance": 37.8, "refund_due": 0, "…": "…" } }
```

If the laundry is lighter than estimated, `refund_due` is greater than 0 and staff record a `"kind": "Refund"` payment. Once the order is Washing or later, weighing → `409 WEIGHT_LOCKED`.

### 3.5 Move through the pipeline: `POST /orders/:id/status` (Staff)

```json
{ "next_status": "Washing", "expected_status": "Received" }
```

```json
{
  "data": {
    "status": "Washing", "machine": { "code": "W2", "type": "Washer", "id": "…" }, "loads": 1, "…": "…",
    "transition": {
      "from": "Received", "to": "Washing", "machine": "W2", "freed_machine": null, "loads": 1,
      "supply_deductions": [
        { "supply": "Liquid detergent", "unit": "L", "used": 0.1, "stock_after": 19.9, "shortfall": 0 },
        { "supply": "Fabric conditioner", "unit": "L", "used": 0.08, "stock_after": 5.4, "shortfall": 0 }
      ],
      "low_stock": [{ "supply": "Fabric conditioner", "stock": 5.4, "reorder_level": 8, "unit": "L" }],
      "points_awarded": 0
    }
  }
}
```

| Situation | Response |
|---|---|
| skipping a step (Received → Folding) | `409 INVALID_TRANSITION` |
| someone already moved it | `409 STALE_STATUS` "LND-0160 is now Washing (you saw Received). Refresh and try again." |
| Booked → Received before weighing | `409 WEIGHT_REQUIRED` |
| no Available washer / dryer | `409 NO_WASHER_AVAILABLE` "All washers are in use or under maintenance" / `NO_DRYER_AVAILABLE` |
| → Completed with a balance | `409 UNPAID_BALANCE` "LND-0155 has an unpaid balance of ₱320.00. Record the payment first." |
| → Completed with an unreviewed e-wallet payment | `409 PAYMENT_PENDING_REVIEW` |

### 3.6 Payments: `POST /orders/:id/payments`

| Caller | Body | Result |
|---|---|---|
| Staff, cash | `{ "method": "Cash", "amount": 37.80 }` | `201`, state **Verified**, counted immediately |
| Customer, e-wallet | `{ "method": "GCash", "amount": 302, "wallet_number": "0917 555 1234", "reference_no": "1012345678901" }` | `201`, state **Pending** until staff verify |
| Staff, refund | `{ "method": "Cash", "amount": 20, "kind": "Refund", "note": "Lighter than estimated" }` | `201`, cannot exceed `refund_due` |

Errors:
- `422 INVALID_WALLET_NUMBER` (must be 09 + 9 digits = 11 digits; spaces and dashes are removed first).
- `422 INVALID_REFERENCE` (8–13 digits).
- `409 DUPLICATE_REFERENCE` (the same GCash/Maya reference was already used; a *rejected* entry does not block a retry).
- `422 OVERPAYMENT` (amount > balance).
- `422 REFUND_EXCEEDS_CREDIT`.
- `409 ORDER_CLOSED`.

To verify or reject, staff call `POST /payments/:id/review` with `{ "approve": true }`, or `{ "approve": false, "note": "Reference not found in GCash history" }`. Reviewing twice → `409 PAYMENT_ALREADY_REVIEWED`.

### 3.7 Public tracking: `GET /track/LND-0164?last4=1234`

```json
{ "data": { "claim_code": "LND-0164", "status": "Washing", "fulfillment": "Walk-in", "payment_status": "Paid",
            "total_amount": 175, "balance": 0, "bill_is_final": true, "summary": "Wash-Dry-Fold: 4 kg",
            "area": null, "created_at": "…", "received_at": "…", "completed_at": null, "updated_at": "…" } }
```

The claim code is normalized, so `lnd 164` works too. A wrong last-4 gives the same `404 ORDER_NOT_FOUND` as an unknown code, so codes cannot be enumerated. The endpoint is rate-limited.

### 3.8 Inventory and catalog (Staff/Admin)

```http
POST /api/v1/supplies/{id}/restock      { "qty": 10, "note": "Supplier delivery, OR #1182" }        → 200 supply (stock 15.4)
PATCH /api/v1/services/{id}             { "price": 36 }                                            → 200 service; audit "price.changed"
POST /api/v1/promos                     { "code": "RAINY15", "kind": "percent", "value": 15,
                                          "weekday": 3, "max_uses": 100, "note": "Wednesday rainy-day promo" } → 201
PATCH /api/v1/machines/{id}/status      { "status": "Maintenance", "note": "Belt check" }          → 200 (409 MACHINE_IN_USE if running)
PATCH /api/v1/admin/users/{id}/role     { "role": "Staff" }                                         → 200 (409 CANNOT_CHANGE_OWN_ROLE)
```

Duplicate names and codes are compared ignoring case and spaces, among active rows: `409 DUPLICATE_SUPPLY`, `DUPLICATE_SERVICE` or `DUPLICATE_PROMO`.

### 3.9 Admin reads

- `GET /admin/dashboard?days=7` returns:
  - `sales_today`, `paid_orders_today`, `unpaid_total`
  - `orders_booked`, `orders_in_process`, `ready_unclaimed`, `out_for_delivery`
  - `pending_payments`, `refunds_due`
  - `low_stock_count`, `low_stock[]`
  - `sales_by_day[]`, `orders_by_service[]` (30 days), `payments_by_method[]` (30 days)
  - `average_rating`, `rating_count`, `recent_activity[]`
- `GET /admin/activity-logs?entity=order&q=LND-0163&limit=50` returns `{ data: [{ id, actor_name, actor_role, action, entity_type, entity_id, summary, details, created_at }], next_cursor }`.

### 3.10 Demo authentication (offline demo only)

```http
POST /api/v1/auth/demo-signup   { "full_name": "Rosa Garcia", "mobile": "0918 222 3344", "email": "rosa@example.test", "password": "…" }  → 201 { access_token, token_type }
POST /api/v1/auth/demo-login    { "email": "ramon@labahub.test", "password": "…" }                                                → 200 { access_token, token_type }
```

New accounts are always **Customer**, whatever the request says. With Supabase, sign-up and sign-in go straight to Supabase Auth, and the `on_auth_user_created` trigger creates the Customer profile.

## 4. Database RPC catalogue

The API calls these with `select public.<fn>(actor_id, …)` inside one transaction. All are `EXECUTE`-able by the owner/service_role only, and each re-checks the actor's role with `require_actor()`.

| RPC | Endpoint | Roles | Locks / guarantees | Audit action |
|---|---|---|---|---|
| `quote_order` | `POST /orders/quote` | all | read-only | — |
| `create_order` | `POST /orders` | all | locks customer row and promo row (points, first-order, max uses) | `order.created`, `payment.submitted` |
| `record_weight` | `POST /orders/:id/weigh` | Staff, Admin | `FOR UPDATE` order; recompute from snapshot | `order.weighed` |
| `advance_order_status` | `POST /orders/:id/status` | Staff, Admin | `FOR UPDATE` order; `SKIP LOCKED` machine pick; supplies locked in id order; earn points once | `order.status_changed`, `supply.low_stock` |
| `cancel_order` | `POST /orders/:id/cancel` | owner (Booked), Staff, Admin | refuses verified payments; reverses redeemed points | `order.cancelled` |
| `record_payment` | `POST /orders/:id/payments` | all (customers: e-wallet, Pending) | `FOR UPDATE` order; unique reference | `payment.recorded` / `submitted` / `refunded` |
| `review_payment` | `POST /payments/:id/review` | Staff, Admin | `FOR UPDATE` payment + order | `payment.verified` / `rejected` |
| `set_machine_status` | `PATCH /machines/:id/status` | Admin | not while In Use | `machine.status_changed` |
| `restock_supply`, `save_supply`, `remove_supply` | supplies | Staff (restock), Admin | `FOR UPDATE` supply; transaction row per change | `supply.*` |
| `save_service`, `remove_service` | services | Admin | price changes affect new orders only | `service.*`, `price.changed` |
| `create_promo`, `remove_promo` | promos | Admin | unique active code | `promo.*` |
| `submit_feedback` | `POST /orders/:id/feedback` | Customer (own, Completed) | one per order | `feedback.submitted` |
| `update_profile` | `PATCH /me` | all | unique mobile | `profile.updated` |
| `set_user_role` | `PATCH /admin/users/:id/role` | Admin | not own role | `user.role_changed` |
| `dashboard_summary` | `GET /admin/dashboard` | Admin | read-only | — |

## 5. Error codes

| HTTP | Codes | Meaning for the user |
|---|---|---|
| 400 / 413 | `BAD_REQUEST` | malformed JSON (400) or a body over 100 kB (413) |
| 401 | `UNAUTHENTICATED` | missing, expired or forged token; the app signs out |
| 403 | `FORBIDDEN` | the role may not do this |
| 404 | `NOT_FOUND`, `ORDER_NOT_FOUND`, `PAYMENT_NOT_FOUND`, `MACHINE_NOT_FOUND`, `SUPPLY_NOT_FOUND`, `SERVICE_NOT_FOUND`, `PROMO_NOT_FOUND`, `CUSTOMER_NOT_FOUND`, `ADDRESS_NOT_FOUND`, `USER_NOT_FOUND` | does not exist, or is not yours |
| 409 | `INVALID_TRANSITION`, `STALE_STATUS`, `WEIGHT_REQUIRED`, `WEIGHT_LOCKED` | status pipeline |
| 409 | `UNPAID_BALANCE`, `PAYMENT_PENDING_REVIEW`, `PAYMENT_ALREADY_REVIEWED`, `ORDER_CLOSED`, `ORDER_NOT_COMPLETED`, `HAS_PAYMENTS` | money rules |
| 409 | `NO_WASHER_AVAILABLE`, `NO_DRYER_AVAILABLE`, `MACHINE_IN_USE` | machine rules |
| 409 | `DUPLICATE_REFERENCE`, `DUPLICATE_PROMO`, `DUPLICATE_SUPPLY`, `DUPLICATE_SERVICE`, `DUPLICATE_MOBILE`, `FEEDBACK_EXISTS` | duplicates |
| 409 | `INSUFFICIENT_POINTS`, `CANNOT_CHANGE_OWN_ROLE`, `IDEMPOTENCY_IN_PROGRESS` | other conflicts |
| 422 | `VALIDATION_ERROR` (+ `fields`), `ADDRESS_REQUIRED`, `INVALID_WALLET_NUMBER`, `INVALID_REFERENCE`, `INVALID_POINTS`, `POINTS_ACCOUNT_REQUIRED`, `POINTS_EXCEED_BILL`, `OVERPAYMENT`, `REFUND_EXCEEDS_CREDIT`, `IDEMPOTENCY_KEY_REUSED` | input rules |
| 422 | `PROMO_INVALID`, `PROMO_EXPIRED`, `PROMO_NOT_STARTED`, `PROMO_WRONG_DAY`, `PROMO_USED_UP`, `PROMO_MIN_SUBTOTAL`, `PROMO_FIRST_ORDER_ONLY`, `PROMO_ACCOUNT_REQUIRED` | promo rules |
| 429 | `RATE_LIMITED` | slow down; see `Retry-After` |
| 500 / 503 | `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE` | safe to retry with the **same** Idempotency-Key |

Database errors are translated in [backend/src/errors.ts](../backend/src/errors.ts):
- `RAISE EXCEPTION 'CODE' USING DETAIL = 'message'` → the code above, with the detail as the message.
- Unique violations → `409`, check violations → `422`.
- Serialization failures and deadlocks are retried automatically, up to 3 times, before reaching the client.
