# 57 Commercial Laundry operations guide

How to configure, run, back up and recover 57 Commercial Laundry. Putting it online the first time (Supabase, Render, the Android APK) is covered step by step in [DEPLOYMENT.md](DEPLOYMENT.md). This guide is the reference for what happens after that.

**Contents**
1. [Environment variables](#1-environment-variables)
2. [Running it](#2-running-it)
3. [Network, retries and idempotency](#3-network-retries-and-idempotency)
4. [RBAC and RLS checklist](#4-rbac-and-rls-checklist)
5. [Backup, restore and seed reset](#5-backup-restore-and-seed-reset)
6. [Incident runbook](#6-incident-runbook)
7. [Housekeeping](#7-housekeeping)

---

## 1. Environment variables

Two files, each with a committed template. Copy the template, fill it in, and **never commit the copy**: both `.env` files are git-ignored.

### API: `backend/.env` (template: [backend/.env.example](../backend/.env.example))

The API checks these at start-up ([backend/src/config.ts](../backend/src/config.ts)). A missing or malformed value stops the server with a clear message.

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | yes | `production` on Render. Demo sign-in is refused in production. |
| `PORT` | no | Default 4000. Render sets its own. |
| `SUPABASE_URL` | yes (supabase mode) | Project URL. Must match the app's `EXPO_PUBLIC_SUPABASE_URL`. |
| `DATABASE_URL` | yes | **Secret.** Session-pooler connection string (port 5432), user `postgres.<project-ref>`. |
| `SUPABASE_JWT_SECRET` | no | Leave empty: tokens are verified with the project's JWKS. Only legacy projects need it. |
| `AUTH_MODE` | yes | `supabase` online, `demo` only for the offline demo. |
| `CORS_ORIGINS` | no | Browser origins allowed to call the API. Native apps send no Origin and are unaffected. |
| `RATE_LIMIT_PER_MINUTE` | no | Default 300 per IP. Sign-in and claim-code tracking are fixed at 20 per minute. |
| `PUSH_ENABLED`, `EXPO_ACCESS_TOKEN` | no | Push is an extra channel; in-app notifications always work. |
| `DEMO_JWT_SECRET`, `DEMO_DATA_DIR` | demo only | `DEMO_DATA_DIR` keeps demo data between restarts. |
| `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | no | Not used by the API. Never put the service-role key in the app. |

### App: `mobile/.env` (template: [mobile/.env.example](../mobile/.env.example))

Everything here is **built into the app** and readable by anyone who installs it, so only public values belong here.

| Variable | Notes |
|---|---|
| `EXPO_PUBLIC_API_URL` | e.g. `https://<service>.onrender.com/api/v1`. In development, `localhost` is swapped for the PC's address automatically. |
| `EXPO_PUBLIC_AUTH_MODE` | `supabase` or `demo`. Must match the API's `AUTH_MODE`. |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | The anon (publishable) key is public by design; Row-Level Security protects the data. |
| `EXPO_PUBLIC_EAS_PROJECT_ID` | Push notifications in a built app. Expo Go and the web preview skip push. |

Android keyboard behavior is set in [mobile/app.json](../mobile/app.json): `"softwareKeyboardLayoutMode": "resize"`. It takes effect in a **built** app (EAS APK or development build). Expo Go uses its own setting, which is also `resize`.

---

## 2. Running it

| Situation | Commands | Data |
|---|---|---|
| Offline demo on one PC | `npm run dev:demo`, then `npm run dev:web` | Fresh seed on every start (PGlite, in-process). |
| Demo on phones (same Wi-Fi or hotspot) | `npm run dev:demo`, then `powershell -ExecutionPolicy Bypass -File mobile/scripts/start-phone.ps1` (add `-Wifi` for Wi-Fi) | Same. |
| Against Supabase from a PC | `npm run dev:api` with `backend/.env`, then `npm run dev:mobile` | The Supabase project. |
| Online | API on Render, app as APK or in Expo Go | See [DEPLOYMENT.md](DEPLOYMENT.md). |

After changing anything under `mobile/`, restart Metro with a clean cache once if the phone shows stale screens: `npx expo start --clear`.

**Schema changes** always go in a **new** numbered file in `supabase/migrations/`; never edit a migration that has already been applied. Apply them with:

```powershell
npm run db:migrate -- --status
npm run db:migrate
```

`db:migrate` uses `DATABASE_URL` from `backend/.env`, applies one transaction per file, and records each file in the same history table the Supabase CLI uses. It never applies `supabase/seed.sql`.

---

## 3. Network, retries and idempotency

Mobile data in the Philippines drops often, and people double-tap. Every layer assumes a request may be lost or sent twice.

### In the app ([mobile/src/lib/api.ts](../mobile/src/lib/api.ts))

- **Timeout:** 15 s per attempt, then the attempt is cancelled.
- **Automatic retries:** up to 2 retries for network errors, timeouts, `408`, `429` and `5xx`.
  - Backoff is 400 ms, 800 ms, 1.6 s … capped at 5 s, with jitter so many phones don't retry in lockstep.
  - A `Retry-After` header is honored (capped at 10 s).
- **Writes carry an `Idempotency-Key`.** The same key is reused for every retry of the same action, including a manual "Try again" after an error, so a retried booking or payment can't be created twice.
- **401 handling:** the app signs out only when the server rejects the token the app *currently* holds. A request that went out without a token or with an older token (during a hot reload, a token refresh or an account switch) just fails; it doesn't end the session.
- **Start-up while offline:** the saved session is kept and the app shows an offline screen with **Try again**, instead of signing the user out.
- **Buttons** show a spinner and ignore taps while a request is in flight.

### In the API ([backend/src/http.ts](../backend/src/http.ts))

- `mutate()` stores the idempotency key **in the same database transaction** as the write.
  - Retry of a committed request → the stored response is replayed with `Idempotent-Replayed: true`.
  - Two identical requests at the same moment → the second waits on the key's unique index, then replays.
  - Same key, different body → `409 IDEMPOTENCY_KEY_REUSED`.
  - A business error (for example "no free washer") rolls the key back too, so the user can fix it and retry with the same key.
- Transient database errors (serialization failure `40001`, deadlock `40P01`, dropped connection `57P01` / `08006` / `08003`) are retried up to 3 times inside the API.
- Unique indexes are the last line of defense: one GCash/Maya reference number, one supply deduction per order, one loyalty earn per order.

Tests: IT-I01 (idempotency), IT-C01 (concurrency, real PostgreSQL). See [TESTING.md](TESTING.md).

---

## 4. RBAC and RLS checklist

Run through this after every schema change and before a defense or go-live.

| Check | How | Test |
|---|---|---|
| Role comes from `profiles.role`, never from the token | Change a user's role in **Manage → Users & roles**; their next request uses the new role. | IT-S01 |
| Customers see only their own orders | Sign in as two customers; neither sees the other's orders or claim codes. | IT-S02 |
| Staff run the counter and restock supplies, but cannot change prices, promos, supply items, machine status or roles | As staff, those screens and buttons are missing, and the API returns 403 if they are called directly. | IT-S02 |
| RPCs re-check the role (defense in depth) | Calling a business function directly as a customer is refused. | IT-S03 |
| RLS is on for every table | In the Supabase SQL editor: `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity;` returns **no rows**. | IT-S04 |
| The anon key can read the price list but no orders | IT-S04 covers anon, customer, staff and admin. | IT-S04 |
| The audit log is append-only | `update` / `delete` on `activity_log` fails, even for the owner. | IT-A01 |
| No demo accounts online | `select email from auth.users where email like '%@labahub.test';` returns no rows on the online project. | IT-M01 |
| Secrets are not in git | `git grep -n "postgresql://"` shows only the placeholder in `backend/.env.example`. | — |

---

## 5. Backup, restore and seed reset

### What is worth backing up

All business data lives in the Supabase PostgreSQL database: orders, payments, customers, the audit log and settings. The API and app hold no data of their own and can be redeployed from git at any time.

### Supabase's own backups

The free plan doesn't include downloadable daily backups. Take your own before risky changes (migrations, bulk edits, the defense) and at least weekly while the shop is using the system.

### Taking a backup

You need PostgreSQL 17 client tools (`pg_dump`, `psql`) or the Supabase CLI. Use the **session pooler** connection string from `backend/.env`. Store backups somewhere private: they contain customer names and mobile numbers.

Supabase CLI (works with a linked project):

```powershell
npx supabase db dump --linked -f backups/labahub-schema.sql
npx supabase db dump --linked --data-only -f backups/labahub-data.sql
```

Or `pg_dump`, which produces one compressed file that is easier to restore:

```powershell
$env:PGURL = "<DATABASE_URL from backend/.env>"
pg_dump $env:PGURL --format=custom --no-owner --schema=public --schema=auth --file "backups/labahub-$(Get-Date -Format yyyyMMdd-HHmm).dump"
```

Including the `auth` schema keeps sign-in accounts linked to their profiles. Without it, restored profiles would point at users that no longer exist.

### Restoring

Restore into a **new, empty** Supabase project or a local stack, never on top of live data:

```powershell
pg_restore --dbname "<target connection string>" --no-owner --clean --if-exists "backups/labahub-YYYYMMDD-HHMM.dump"
```

Then:
1. Point `DATABASE_URL` / `SUPABASE_URL` (Render) and the app's Supabase URL and key at the new project.
2. Check `GET /api/v1/health`.
3. Sign in as the owner and open the Dashboard and Activity log to confirm the data is there.

**Rehearse a restore once** before relying on it.

### Resetting demo data

| Where | How |
|---|---|
| Offline demo (`npm run dev:demo`) | Stop and start it again: every start loads fresh migrations and seed. If you set `DEMO_DATA_DIR`, delete that folder first. |
| Local Supabase stack | `npx supabase start`, then `npx supabase db reset`. That re-runs all migrations and `supabase/seed.sql` (`[db.seed]` in `supabase/config.toml`). |
| Online project | **Never seed it.** The seed has a published password. To start over online, take a backup, then create a fresh project and run `npm run db:migrate` against it. |

---

## 6. Incident runbook

Start every investigation with the **request ID**. Every API error carries one (`X-Request-Id` header and `error.request_id` in the body). Full-screen errors in the app show its first 8 characters as **Ref xxxxxxxx**: ask staff to read it out, then search for it in Render's logs.

| Symptom | Check | Fix |
|---|---|---|
| App says "Cannot reach 57 Commercial Laundry" | Open `https://<api>/api/v1/health` in a phone browser. | Free Render plan: wait up to a minute for it to wake. Otherwise check Render's logs. |
| Health returns 500 | Render logs show a database error. | Fix `DATABASE_URL` (session pooler, `postgres.<project-ref>` user, correct password). The Supabase project may also be paused: resume it from the dashboard. |
| Everyone is signed out or gets "Please sign in again" | `SUPABASE_URL` on Render vs the app's `EXPO_PUBLIC_SUPABASE_URL`. | Make them the same project. |
| Many `429 RATE_LIMITED` | All phones share one hotspot or Wi-Fi IP. | Raise `RATE_LIMIT_PER_MINUTE` on Render. |
| Staff can't complete an order | The order has a balance or an unverified e-wallet payment (`UNPAID_BALANCE` / `PAYMENT_PENDING_REVIEW`). | Record or verify the payment first. This is intended. |
| "No free washer/dryer" | Shop → Machines. | Finish a running load or take a machine out of Maintenance. |
| Supply shows negative or wrong stock | Activity log, filtered by stock changes. | Restock with a note; every change is logged. |
| Wrong price or promo charged | The order keeps a snapshot of the price and promo used. | Fix the price list for future orders; refund or collect the difference on the order. |
| Data was deleted or changed by mistake | Activity log shows who and when. | Restore the backup into a **separate** project, copy the needed rows back, and log what was done. |

After an incident, write down the request ID, time, cause and fix in the capstone log.

---

## 7. Housekeeping

- **Idempotency keys** are kept forever by default. Clearing keys older than 7 days is safe, because no app retries that long. Run it monthly in the SQL editor:
  ```sql
  delete from public.idempotency_keys where created_at < now() - interval '7 days';
  ```
- **Supabase pauses** a free project after a week without activity. Open the app or dashboard before demos.
- **npm audit:** `npm audit` reports 7 moderate warnings in two chains of Expo SDK dependencies (no fix without an SDK upgrade):
  - `expo` → `@expo/fingerprint` → `minimatch`: build-time tooling that never runs on a phone.
  - `react-native-qrcode-svg` → `react-native-svg` → `css-select` → `css-what`: in the app, but the flaw only matters when parsing untrusted CSS or SVG. 57 Commercial Laundry draws QR codes from the claim code and parses neither.

  Recheck after each Expo SDK upgrade. Do not run `npm audit fix --force`: it would downgrade Expo from SDK 58 to 52 and `react-native-svg` to 10, breaking the app.
- **Rotate secrets** (database password, `EXPO_ACCESS_TOKEN`) if they ever appear in a screenshot, chat or commit. Then update Render and `backend/.env`.
