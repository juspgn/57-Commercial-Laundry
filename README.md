# 57 Commercial Laundry — Mobile-Based Laundry Shop Management System

This app runs **57 Commercial Laundry**, a single-branch Philippine laundry shop, from a phone. It has three roles:

| Role | What they do in the app |
|---|---|
| **Customer** | Book a pickup or drop-off and see an *estimated bill*. Track the order by claim code, QR code and status timeline. Pay with GCash or Maya after weighing. Earn and redeem points. Rate the service. |
| **Staff** | Use the order board, enter counter orders, and weigh laundry to confirm the *final bill*. Move orders through the pipeline (washers and dryers are assigned automatically). Record cash, verify e-wallet payments and restock supplies. |
| **Admin** | Everything Staff can do, plus the dashboard, prices and promos, supplies and machines, customers, feedback, users and roles, and the audit trail. |

Stack:

- **Mobile:** React Native (Expo SDK 58) + TypeScript.
- **API:** Node + Express 5 + TypeScript.
- **Database and auth:** Supabase (PostgreSQL 17 + Auth + RLS + Realtime).
- **Push notifications:** Expo push, delivered through FCM and APNs. No paid SMS.

## Documentation

| Document | Contents |
|---|---|
| [docs/BLUEPRINT.md](docs/BLUEPRINT.md) | Architecture, data model, business rules and where each one is enforced, and an implementation guide: billing calculator, unpaid-completion guard, machine assignment, load-based supply deduction, audit logger, idempotency, and mobile screen and state structure. |
| [docs/API_CONTRACT.md](docs/API_CONTRACT.md) | REST endpoints, RBAC matrix, request and response examples, RPC catalogue, error codes. |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Putting it online: Supabase, the API on Render, the Android APK from EAS Build, the first Admin, iPhone options. |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Environment variables, running modes, network retries and idempotency, RBAC + RLS checklist, backup, restore and seed reset, incident runbook. |
| [docs/TESTING.md](docs/TESTING.md) | Test catalogue and business-rule map, mobile UX/keyboard/E2E checklist for real phones, palette contrast table, ISO/IEC 25010 mapping (2011 and 2023 names) and a Likert questionnaire for the defense. |

## Quick start: offline demo (no Supabase account needed)

You need Node.js 22 or newer; this project was verified on Node 26.15 / npm 11.

```powershell
npm install
npm run dev:demo
```

That starts the API on `http://localhost:4000/api/v1`. It runs the same migrations and seed as Supabase, inside an in-process PostgreSQL (PGlite). Every restart begins with fresh demo data.

In a second terminal:

```powershell
npm run dev:web
```

That starts the app in a browser at `http://localhost:8081`. Use your browser's device toolbar to view it at phone size.

To try it on a phone, use Expo Go or a development build:

1. Connect the phone and the computer to the same Wi-Fi.
2. Create `mobile/.env` from [mobile/.env.example](mobile/.env.example).
3. Set `EXPO_PUBLIC_API_URL=http://<your-computer's-IP>:4000/api/v1`.
4. Run `npm run dev:mobile` and scan the QR code.

Or let [mobile/scripts/start-phone.ps1](mobile/scripts/start-phone.ps1) do steps 2–4. It finds this PC's address, points the app at the API there and prints the QR code:

```powershell
powershell -ExecutionPolicy Bypass -File mobile/scripts/start-phone.ps1
```

By default it waits for one of two direct phone-to-PC links:
- **An iPhone on a USB cable.** Turn on Personal Hotspot on the iPhone, plug it in and tap Trust. Windows needs the free *Apple Devices* app for the USB driver.
- **This PC's Windows Mobile Hotspot,** with the phone joined to it.

Add `-Wifi` to use the same Wi-Fi instead.

Expo Go opens the project only when the **same free Expo account** is signed in on both the PC and the phone:
- On the PC, run `npx expo login` once.
- On the phone, sign in to the Expo Go app.

Don't press `s` in the Expo terminal. It switches to development-build mode, which this app doesn't use.

The sign-in screen lists the demo accounts. Tap one, then tap **Sign in**. The demo password is the one in [supabase/seed.sql](supabase/seed.sql), and it is for local demo data only.

| Account | Role | Good for showing |
|---|---|---|
| Teresa Robles (`owner@labahub.test`) | Admin | Dashboard, pricing, users and roles, audit trail |
| Ramon Bautista (`ramon@labahub.test`), Liza Mendoza (`liza@labahub.test`) | Staff | Board, weighing, payments, machines, restock |
| Juan Dela Cruz, Maria Santos, Jose Reyes, Ana Dela Cruz, Mark Villanueva | Customer | Booking, tracking, points, feedback |

> **OneDrive note:** this folder is inside OneDrive. `npm install` writes tens of thousands of small files into `node_modules`, which OneDrive will try to sync. That is slow and can lock files. Copy the project to a folder outside OneDrive (for example `C:\dev\labahub`) before running `npm install`. Alternatively, pause OneDrive syncing while you work.

## Running against Supabase

1. Create a Supabase project. In the region list, Singapore is closest to the Philippines.
2. Apply the schema (migrations only; no demo data in production):
   ```powershell
   npx supabase login
   npx supabase link --project-ref YOUR-PROJECT-REF
   npx supabase db push
   ```
3. Configure the API:
   - Copy [backend/.env.example](backend/.env.example) to `backend/.env`.
   - Fill in `SUPABASE_URL` and `DATABASE_URL`.
   - Run `npm run dev:api`.
4. Configure the app:
   - Copy [mobile/.env.example](mobile/.env.example) to `mobile/.env`.
   - Set `EXPO_PUBLIC_AUTH_MODE=supabase`, the project URL and the anon key.
5. Make the first Admin:
   - Sign up in the app, then run this in the Supabase SQL editor:
     ```sql
     update public.profiles set role = 'Admin'
      where id = (select id from auth.users where email = 'owner@your-shop.ph');
     ```
   - After that, use **Manage → Users & roles** in the app.

For a local Supabase stack with demo data (`supabase start` + `supabase db reset`), see [docs/OPERATIONS.md](docs/OPERATIONS.md#5-backup-restore-and-seed-reset).

## Project layout

```
labahub/
├─ supabase/
│  ├─ migrations/            ← the schema (schema.sql, split by concern; run in order)
│  │  ├─ …0001_core_schema.sql           tables, enums, constraints, indexes, audit-log lock
│  │  ├─ …0002_order_workflow.sql        billing, promos, create/weigh/advance/cancel RPCs
│  │  ├─ …0003_payments_inventory_admin.sql  payments, machines, supplies, catalog, users, dashboard
│  │  ├─ …0004_rls_and_grants.sql        Row-Level Security, grants, realtime
│  │  └─ …0005_reference_data.sql        price list, promo codes, W1–W4 / D1–D3, supply items
│  ├─ seed.sql               ← demo users, addresses and orders made through the real RPCs
│  └─ tests/pglite_bootstrap.sql  ← stand-ins for Supabase's auth schema in tests and demo
├─ shared/                   ← TypeScript used by both API and app: billing math, validation, types
├─ backend/                  ← Express API (routes → controllers → services/RPCs), tests
└─ mobile/                   ← Expo app (navigation per role, screens, API client, push)
```

## Scripts (run from the project root)

| Command | What it does |
|---|---|
| `npm run dev:demo` | API with the offline demo database (PGlite) |
| `npm run dev:api` | API against Supabase (`backend/.env`) with auto-reload |
| `npm run dev:web` / `npm run dev:mobile` | Expo in the browser / Expo dev server for phones |
| `npm test` | Shared unit tests, then the API integration tests on PGlite |
| `npm run typecheck` | `tsc --noEmit` in all three workspaces |
| `npm run build -w @labahub/api` → `npm start -w @labahub/api` | Production build and start of the API |

## Verification status (Dec 11, 2026)

- **Tests:**
  - 84 shared unit tests pass (billing, validation and the 3-step booking rules).
  - 67 API tests pass: 64 integration tests on PGlite and 3 config unit tests.
  - 2 concurrency tests run only against a real PostgreSQL (`TEST_DATABASE_URL`, see [docs/TESTING.md](docs/TESTING.md)). They were not run in this environment.
- **Type checks:** pass for `shared`, `backend` and `mobile`.
- **Manual check:** every role's main flows were exercised in the browser preview at 375×812 against the demo API. Not yet run on a device for this version: the keyboard checklist, swipe-back, the camera QR scanner and push notifications ([docs/TESTING.md § 5](docs/TESTING.md#5-mobile-ux-keyboard-and-e2e-checklist)).
