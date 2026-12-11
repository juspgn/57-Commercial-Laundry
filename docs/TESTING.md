# 57 Commercial Laundry testing guide

What is tested, how to run it, the manual checks for phones, and how the evidence maps to ISO/IEC 25010 for the capstone defense.

**Contents**
1. [Running the tests](#1-running-the-tests)
2. [Automated test catalogue](#2-automated-test-catalogue)
3. [Business rule → test map](#3-business-rule--test-map)
4. [Edge cases covered](#4-edge-cases-covered)
5. [Mobile UX, keyboard and E2E checklist](#5-mobile-ux-keyboard-and-e2e-checklist)
6. [Palette contrast](#6-palette-contrast)
7. [ISO/IEC 25010 mapping](#7-isoiec-25010-mapping)
8. [User acceptance questionnaire (Likert)](#8-user-acceptance-questionnaire-likert)
9. [Verification log](#9-verification-log)

---

## 1. Running the tests

From the project root:

```powershell
npm test
```

That runs the shared unit tests (Vitest), then the API integration tests. The API tests start an in-process PostgreSQL (PGlite), apply the **real** migrations and seed, and call the Express app over HTTP, so they exercise the same SQL that runs on Supabase. No account, Docker or internet is needed.

```powershell
npm run typecheck
```

That runs `tsc --noEmit` in `shared`, `backend` and `mobile`.

**Concurrency tests (IT-C01)** need a real PostgreSQL, because PGlite runs one connection at a time. Point them at a disposable database, for example a local Supabase stack, never the online project:

```powershell
npx supabase start
$env:TEST_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
npm test -w @labahub/api
```

Without `TEST_DATABASE_URL` those 2 tests are reported as skipped.

---

## 2. Automated test catalogue

IDs are stable: cite them in the manuscript and defense slides. `UT` = unit test, `IT` = integration test.

### Shared logic: [shared/test](../shared/test)

| ID | What it proves |
|---|---|
| UT-B01, UT-B02 | The two worked examples from the proposal: Figure 1 (8 kg WDF, pickup & delivery, SUKI10 → ₱302.00) and Figure 3 (7.5 kg + conditioner, walk-in → ₱282.50). |
| UT-B03 – B07 | 5 kg minimum, actual weight above it, per-piece/per-pair pricing, flat add-ons, delivery fee never discounted. |
| UT-B08 – B14 | Fixed promo capped at the subtotal; half-up rounding to the centavo; 100 points = ₱50 after the promo; points capped; never negative; no floating-point drift. |
| UT-L01 – L04 | Loads per 7 kg (and custom kg/load), supply needed per load, never deducting below zero. |
| UT-S01 | Low stock means stock ≤ reorder level. |
| UT-P01, UT-P02 | 1 point per ₱50 completed; suggests the largest redeemable block. |
| UT-BK01 – BK04 | Booking step 1: walk-in needs no address; pickup and delivery-only need street, barangay and city; a saved address skips typed checks. |
| UT-BK05 – BK08 | Booking step 2: at least one service, valid quantities, and pickup & delivery needs a date **and** a time slot. |
| UT-BK09, BK10, BK12 | Booking step 3: cash or pay-after-weighing needs nothing more; paying now by GCash/Maya needs a 09 number and an 8–13 digit reference; empty fields get plain "Enter …" messages. |
| UT-BK11 | "Book" jumps back to the earliest step that has a problem. |
| UT-V01 – V06 | Mobile/GCash/Maya numbers, reference numbers, claim-code normalization. |
| UT-V07 – V14 | Request schemas: addresses, quantities (≤ 2 decimals, ≤ 500), e-wallet fields, promo limits, 1–5 star ratings, units. |
| UT-T01, UT-F01 | Release step (walk-in → Ready for Pickup, others → Out for Delivery); peso, mobile and quantity formatting. |

### API and database: [backend/test](../backend/test)

| ID | What it proves |
|---|---|
| UT-C01 | Configuration: `.env.example` is valid as copied; demo sign-in refused in production; malformed values rejected. |
| IT-P01 | TypeScript and PostgreSQL bills agree to the centavo on 500 random orders, and on washer loads for every weight 0–60 kg in 0.01 kg steps. |
| IT-R01 | **No completion while unpaid**, in the API and in the database itself; waits for pending e-wallet verification. |
| IT-R02 | **Machine lock:** no free washer/dryer → blocked, with stock untouched; a running machine can't go into maintenance. |
| IT-R03 | Status pipeline: no skipped steps (API and direct SQL), stale screens rejected; cancellation rules and points returned. |
| IT-R04 | Duplicate GCash reference, promo code, supply and service names rejected (case/space-insensitive). |
| IT-R05 | Promo and points rules: unknown codes, first-order promo, weekday promos in Manila time, points in blocks of 100. |
| IT-R06 | Input validation repeated in the database: addresses, wallet fields, time slots, past dates. |
| IT-C01 | Concurrency on real PostgreSQL: two staff racing for the last washer → exactly one wins; points credited once. |
| IT-I01 | Idempotency: retried requests replay instead of creating a second order or payment; key reuse refused; retry after a business error works. |
| IT-A01 | Audit trail logs order, payment, price, stock and machine changes with actor and role; it can't be edited or deleted. |
| IT-D01, IT-L01 | Admin dashboard figures; board filters and search. |
| IT-M01 | Production bootstrap ships the price list, promos, machines and supplies but **no accounts or orders**. |
| IT-D02 | Demo sign-in/sign-up (demo mode only): sign-up always creates a Customer. |
| IT-W01 | Full counter walk-in: weigh → wash → dry → fold → ready → pay → complete → rate, with machines, supplies, points and notifications. |
| IT-W02 | App booking: estimate → shop weighing recomputes the bill → e-wallet verified only by staff → difference collected, overpayment refused. |
| IT-W03 | Lighter than estimated: prepaid customer is shown and given a refund. |
| IT-W04 | Public claim-code tracking needs the mobile's last 4 digits and hides personal details. |
| IT-S01 – S04 | Security: forged tokens rejected; role taken from `profiles`; endpoint RBAC; RBAC inside RPCs; Row-Level Security for every role, including anonymous. |

---

## 3. Business rule → test map

| Business rule | Enforced in | Tests |
|---|---|---|
| Fees: Walk-in ₱0, Pickup & Delivery ₱50, Delivery Only ₱30 | DB `fulfillment_fee()`; live bill in the app | UT-B01, UT-B07, IT-W02 |
| 5 kg minimum (WDF, Wash-Dry); add-ons flat per order | DB `calc_bill()`; shared `computeBill` | UT-B03 – B06, IT-P01 |
| Estimated bill until weighed; only weighing makes it final | DB `record_weight` | IT-W02, IT-W03 |
| Promo codes and points | DB `resolve_promo()`, `build_quote` | UT-B08 – B12, IT-R05 |
| GCash/Maya number and unique reference | Shared validators, API schema, DB constraints | UT-V01 – V04, UT-V11, UT-BK10, IT-R04, IT-R06 |
| Booking step validation (address, schedule, payment) | Shared `bookingStepErrors` used by the app | UT-BK01 – BK12 |
| Status flow, one step at a time | DB `allowed_next_statuses()` + trigger | UT-T01, IT-R03 |
| **No completion while unpaid** | DB RPC + check constraint | IT-R01, IT-W01 |
| **Machines assigned/freed automatically; none free → blocked** | DB `FOR UPDATE SKIP LOCKED` | IT-R02, IT-W01, IT-C01 |
| **Supplies deducted per 7 kg load in the same transaction** | DB `calc_loads()` + deduction | UT-L01 – L04, IT-W01 |
| **Every change audit-logged; log is append-only** | DB `log_activity()` + trigger | IT-A01 |
| Exactly-once writes on flaky networks | API `mutate()` + idempotency table | IT-I01 |
| Role-based access | API middleware, RPC checks, RLS | IT-S01 – S04 |

---

## 4. Edge cases covered

- **Money:** ₱0.005 rounding (half-up), 1,000 tiny items without drift, discount larger than the subtotal, points worth more than what's left, never a negative total.
- **Weight:** exactly at the 5 kg minimum, just below, 0.01 kg steps up to 60 kg, more than 2 decimals rejected, above 500 rejected.
- **Payments:** pending GCash not counted until verified; the same reference twice; overpayment refused; refund when lighter than the estimate.
- **Concurrency:** two staff starting the last free washer; two completions at once; a double-tapped "Book" button.
- **Network:** a request retried after the server committed it (replayed, not duplicated); a key reused for a different body; a hot reload or account switch while requests are in flight (doesn't sign the user out).
- **Time:** weekday promos use Asia/Manila time, not the server's; past pickup dates and unknown time slots rejected.
- **Security:** forged and malformed tokens; a token claiming Admin for a Customer; a customer calling RPCs directly with the public key; anonymous access.

---

## 5. Mobile UX, keyboard and E2E checklist

Run this on **at least one Android phone and one iPhone** before the defense, with the phone's text size at default and again at the largest setting. Mark each row Pass / Fail / N/A and note the device.

### 5.1 Keyboard safety

| # | Check | Expected |
|---|---|---|
| K1 | Sign in: tap Email, type, press **Next** | Focus moves to Password; the keyboard stays open. |
| K2 | Sign in: with the keyboard open | The **Sign in** button is fully visible above the keyboard, and one tap signs in (no first tap lost to dismissing the keyboard). |
| K3 | Sign up: fill all fields using only **Next** | Each Next moves to the following field; the last one shows **Done**. The sticky **Create account** bar stays above the keyboard. |
| K4 | Book → New address: fill using **Next** | Street → Barangay → City → Landmark; the focused field is never hidden behind the keyboard. |
| K5 | Book → Next with empty fields | The first empty field gets focus, and a red line above the button names the problem. |
| K6 | Book step 3 → GCash → Pay now | Number and reference fields slide in; the focused one scrolls into view. |
| K7 | Staff New walk-in, Weigh, Record payment, Restock sheet | Every sticky action bar and bottom sheet rides above the keyboard. |
| K8 | Number pads on iPhone (weight, amount, quantity) | iOS number pads have **no Return key**. Dragging the form down dismisses the keyboard; tapping the next field also works. Expected, not a bug. |
| K9 | Android | The bottom tab bar hides while the keyboard is open, then comes back. |
| K10 | Rotate or split screen (Android) | Layout reflows; nothing is cut off. |

### 5.2 Motion and feedback

| # | Check | Expected |
|---|---|---|
| M1 | Open an order, then swipe back from the left edge (iPhone) or press Back (Android) | Screens slide; back works from every stacked screen. |
| M2 | Switch tabs | The active tab's pill animates; the switch feels instant. |
| M3 | Booking Next / Back | Steps slide in from the right going forward and from the left going back; the progress bar grows. |
| M4 | Press any button or card | It shrinks slightly (0.97) and springs back. |
| M5 | Change weight on Weigh or services on Book | Totals count to the new amount; nothing jumps. |
| M6 | Turn on the phone's **Reduce motion** setting | Animations are replaced by instant changes; everything still works. |
| M7 | Slow network (phone in a weak-signal spot) | Skeleton placeholders show while loading; buttons show a spinner and ignore extra taps. |
| M8 | Airplane mode, then open a screen | A clear "You are offline" message with **Try again**; turning data back on and tapping it recovers. |

### 5.3 End-to-end on several phones

Use three phones signed in as Customer, Staff and Owner (in demo mode, use the demo role picker). Screens refresh when you open them and while they stay open: every 15 s for the staff board and machines, 20–30 s for order details, payments and the customer's orders. With Supabase online, Realtime pushes order and notification changes immediately.

| Step | Phone | Action | Expected on the other phones |
|---|---|---|---|
| E1 | Customer | Book a pickup, pay now by GCash with a test reference | Staff: the order appears under **New / Weigh → To weigh**; "e-wallet payments to verify" increases. |
| E2 | Staff | Verify the GCash payment | Customer: payment shows as confirmed; a notification arrives. |
| E3 | Staff | Weigh & confirm the bill with a different weight | Customer: final bill replaces the estimate; notified of the new total. |
| E4 | Staff | Move the order through Washing → Drying → Folding | A washer, then a dryer, is assigned and freed automatically (Shop tab). Customer: timeline advances. |
| E5 | Staff | Release it (Out for Delivery), then tap **Move to Completed** while a balance remains | Completion is refused until the balance is paid; the card offers **Pay ₱x**. |
| E6 | Staff | Record the balance, then complete | Customer: points credited once; "Rate your laundry" appears. |
| E7 | Customer | Rate the order | Owner: rating shows in Insights and Feedback. |
| E8 | Owner | Dashboard and Activity log | Sales, unpaid, workload and every step above with who did it and when. |
| E9 | Anyone | Track by claim code on the sign-in screen (needs the mobile's last 4 digits) | Status only; no name, address or phone shown. |

### 5.4 Accessibility spot checks

- VoiceOver (iPhone) or TalkBack (Android): every button, tab, radio card and checkbox is announced with a name and state.
- Every touch target is at least 48 × 48.
- Status badges show text plus color, so color is never the only cue.
- Largest system text size: no clipped labels on Sign in, Book, Orders and Dashboard.

---

## 6. Palette contrast

WCAG 2.1 AA requires 4.5:1 for text and 3:1 for meaningful non-text UI (WCAG 1.4.11). Ratios below were computed from the hex values in [mobile/src/theme.ts](../mobile/src/theme.ts).

| Use | Colors | Ratio | Needs | Result |
|---|---|---|---|---|
| Body text | `#0F172A` on `#F8FAFC` | 17.06:1 | 4.5:1 | Pass |
| Body text on card | `#0F172A` on `#FFFFFF` | 17.85:1 | 4.5:1 | Pass |
| Muted text | `#475569` on `#F8FAFC` | 7.24:1 | 4.5:1 | Pass |
| Placeholder | `#64748B` on `#FFFFFF` | 4.76:1 | 4.5:1 | Pass |
| White on primary (header, buttons) | `#FFFFFF` on `#2563EB` | 5.17:1 | 4.5:1 | Pass |
| Tint text on the blue header | `#EFF6FF` on `#2563EB` | 4.75:1 | 4.5:1 | Pass |
| Primary link on card | `#2563EB` on `#FFFFFF` | 5.17:1 | 4.5:1 | Pass |
| Primary text on primarySoft | `#1E40AF` on `#DBEAFE` | 7.15:1 | 4.5:1 | Pass |
| White on the main call-to-action | `#FFFFFF` on `#C2410C` | 5.18:1 | 4.5:1 | Pass |
| Accent text on accentSoft | `#9A3412` on `#FFEDD5` | 6.38:1 | 4.5:1 | Pass |
| Success text on card | `#15803D` on `#FFFFFF` | 5.02:1 | 4.5:1 | Pass |
| Danger text on card | `#B91C1C` on `#FFFFFF` | 6.47:1 | 4.5:1 | Pass |
| White on danger fill | `#FFFFFF` on `#DC2626` | 4.83:1 | 4.5:1 | Pass |
| Warning text on card | `#B45309` on `#FFFFFF` | 5.02:1 | 4.5:1 | Pass |
| Paid / Partial / Unpaid badges | `#166534`/`#DCFCE7`, `#92400E`/`#FEF3C7`, `#991B1B`/`#FEE2E2` | 6.49, 6.37, 6.80:1 | 4.5:1 | Pass |
| Status badges: Booked, Received, Washing | `#5B21B6`/`#EDE9FE`, `#334155`/`#E2E8F0`, `#1E40AF`/`#DBEAFE` | 7.57, 8.40, 7.15:1 | 4.5:1 | Pass |
| Status badges: Drying, Folding, Ready for Pickup | `#155E75`/`#CFFAFE`, `#9D174D`/`#FCE7F3`, `#9A3412`/`#FFEDD5` | 6.49, 6.71, 6.38:1 | 4.5:1 | Pass |
| Status badges: Out for Delivery, Completed, Cancelled | `#115E59`/`#CCFBF1`, `#166534`/`#DCFCE7`, `#991B1B`/`#FEE2E2` | 6.73, 6.49, 6.80:1 | 4.5:1 | Pass |
| Input and control outlines | `#7C8BA1` on `#FFFFFF` | 3.46:1 | 3:1 | Pass |
| Orange progress bar on the canvas | `#F97316` on `#F8FAFC` | 2.68:1 | 3:1 | Exempt: decorative. A "Step n of 3" label always sits beside it, so color is never the only cue. |

The spec's orange `#F97316` (2.80:1 on white) and emerald `#16A34A` (3.30:1) are too light for text, so they are used only for fills, bars, dots and icons. Text in those hues uses the darker shades above.

---

## 7. ISO/IEC 25010 mapping

ISO/IEC 25010:2011 is the version most capstone rubrics cite. The 2023 revision renamed some characteristics; both names are given so either rubric can be used.

| 2011 characteristic | 2023 name | Sub-characteristics | Evidence in 57 Commercial Laundry |
|---|---|---|---|
| Functional suitability | Functional suitability | Completeness, correctness, appropriateness | Every proposal workflow is implemented for Customer, Staff and Admin. Billing matches the proposal's Figures 1 and 3 to the centavo (UT-B01/B02, IT-P01). Full workflows IT-W01 – W04. |
| Performance efficiency | Performance efficiency | Time behavior, resource utilization, capacity | Lists are paginated; the board polls every 15 s, not continuously; animations run on the UI thread (Reanimated). **Measure for the manuscript:** time from tap to result for Book, Weigh and Complete on a mid-range Android phone over mobile data (stopwatch, 10 trials, report the mean). |
| Compatibility | Compatibility | Co-existence, interoperability | One codebase on Android, iOS and the web preview. Standard REST/JSON API (see API_CONTRACT.md); Supabase Auth; Expo push → FCM/APNs. |
| Usability | **Interaction capability** | Recognizability, learnability, operability, user-error protection, UI aesthetics → *user engagement*, accessibility → *inclusivity* and *self-descriptiveness* | 3 tabs per role; 3-step booking with live estimate; step validation that focuses the first problem; confirm dialogs before booking and final bills; ≥ 48 px touch targets; WCAG AA contrast (§ 6); screen-reader labels; Reduce-motion support; keyboard-safe forms (§ 5.1). |
| Reliability | Reliability | Maturity → *faultlessness*, availability, fault tolerance, recoverability | Retries with backoff; exactly-once writes (IT-I01); database transactions roll back whole operations; constraints duplicate the API checks; offline screen keeps the session; backups and restore (OPERATIONS.md § 5). |
| Security | Security | Confidentiality, integrity, non-repudiation, accountability, authenticity (+ *resistance* in 2023) | Supabase Auth with JWKS verification; RBAC in API **and** RPCs; Row-Level Security on every table (IT-S01 – S04); append-only audit log with actor and role (IT-A01); rate limits; secrets only on the server; claim-code tracking hides personal data (IT-W04). |
| Maintainability | Maintainability | Modularity, reusability, analysability, modifiability, testability | Shared TypeScript package for billing, validation and booking rules used by app and API; layered API (routes → controllers → RPCs); numbered migrations; 151 automated tests plus 2 PostgreSQL-only; strict TypeScript in all workspaces; request IDs in logs. |
| Portability | **Flexibility** | Adaptability, installability, replaceability (+ *scalability* in 2023) | Runs offline on one PC (PGlite), on a hotspot, or online (Supabase + Render); APK via EAS; Expo Go for iPhones without a developer account; config only through `.env`. |
| — | **Safety** *(new in 2023)* | Operational constraint, risk identification, fail safe, hazard warning, safe integration | Fails safe on money: no completion while unpaid, no machine double-booking, no negative stock, no duplicate payments. Warnings for low stock, pending e-wallet payments and bill changes after weighing. |

---

## 8. User acceptance questionnaire (Likert)

Give each respondent group the items for its role after a guided walkthrough (§ 5.3). Suggested groups: customers (n ≥ 15), staff (all), the owner, and IT evaluators (n ≥ 3, who also rate Maintainability and Flexibility).

**Scale:** 5 Strongly agree · 4 Agree · 3 Neutral · 2 Disagree · 1 Strongly disagree

**Interpretation of the weighted mean:**

| Mean | Verbal interpretation |
|---|---|
| 4.21 – 5.00 | Strongly agree (Excellent) |
| 3.41 – 4.20 | Agree (Very good) |
| 2.61 – 3.40 | Neutral (Good) |
| 1.81 – 2.60 | Disagree (Fair) |
| 1.00 – 1.80 | Strongly disagree (Poor) |

| # | Characteristic | Statement | Groups |
|---|---|---|---|
| 1 | Functional suitability | The app lets me do everything I need for my laundry / my work at the shop. | All |
| 2 | Functional suitability | The bill, discounts and points are computed correctly. | All |
| 3 | Functional suitability | The order status shown in the app matches what is actually happening. | Customer, Staff |
| 4 | Performance efficiency | Screens open and actions finish quickly, even on mobile data. | All |
| 5 | Performance efficiency | The app runs smoothly without freezing or draining my battery noticeably. | All |
| 6 | Compatibility | The app works properly on my phone. | All |
| 7 | Compatibility | Updates made on one phone appear correctly on the other phones. | Staff, Owner, IT |
| 8 | Interaction capability | I learned to use the app without needing help. | All |
| 9 | Interaction capability | Buttons, labels and colors are clear and easy to read. | All |
| 10 | Interaction capability | The keyboard never hides the field I am typing in or the button I need. | All |
| 11 | Interaction capability | When I make a mistake, the app tells me clearly what to fix. | All |
| 12 | Interaction capability | The animations make the app feel smooth without slowing me down. | All |
| 13 | Reliability | The app works even when my connection is weak, and nothing is saved twice. | All |
| 14 | Reliability | I never lost data or got a wrong result while using the app. | All |
| 15 | Security | I trust that my personal and payment information is protected. | Customer |
| 16 | Security | Each role only sees and changes what it should. | Staff, Owner, IT |
| 17 | Security | The activity log lets the owner see who changed what and when. | Owner, IT |
| 18 | Safety | The app prevents costly mistakes (completing unpaid orders, double-booked machines, duplicate payments). | Staff, Owner |
| 19 | Maintainability | The system is organized so it can be updated or corrected easily. | IT |
| 20 | Flexibility | The system can be installed and moved to another server or phone easily. | IT |

Report for each item and characteristic: n, weighted mean, standard deviation and verbal interpretation. Keep the raw response sheets for the appendix.

---

## 9. Verification log

| Date | Check | Result |
|---|---|---|
| Dec 11, 2026 | `npm run typecheck` (shared, backend, mobile) | Pass |
| Dec 11, 2026 | `npm test`: shared unit tests | 84 passed |
| Dec 11, 2026 | `npm test`: API tests on PGlite | 67 passed, 2 skipped (IT-C01 needs `TEST_DATABASE_URL`) |
| Dec 11, 2026 | Browser preview at 375 × 812 against the demo API | Customer: booking with validation focus, live estimate, SUKI10, GCash pay-now, order LND-0164 created. Staff: board, weigh queue, weighing with the difference confirm, restock sheet. Owner: dashboard, insights, manage. Demo role switching. |
| — | Native-only items: keyboard on real phones (§ 5.1), swipe-back, camera QR scan, push | **Not yet run.** Record results here after testing on Android and iPhone. |
