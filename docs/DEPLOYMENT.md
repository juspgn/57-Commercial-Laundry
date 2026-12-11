# Putting LabaHub online

On the hotspot, everything runs on one PC. Online, three pieces move to free cloud services, so phones work from anywhere on mobile data or Wi-Fi:

```
Phone app (Android APK from EAS Build, or Expo Go)
   ├─ sign-in ───────────────► Supabase Auth
   └─ every action ──► LabaHub API on Render ──► Supabase PostgreSQL (schema from supabase/migrations)
```

| Piece | Service | Cost | Limits worth knowing |
|---|---|---|---|
| Database and sign-in | Supabase | Free | The project pauses after a week without activity; resume it from the dashboard. Built-in email: only a few messages per hour. |
| API | Render web service | Free | Sleeps after about 15 minutes idle; the first request then takes up to a minute. The Starter plan stays awake. |
| Android app | EAS Build (Expo) | Free tier | Builds wait in a queue, usually 10–30 minutes. |
| iPhone app | — | Apple Developer Program, $99/year | Needed to install a built app on iPhones; see step 7. |

**Rules:**
- Secrets (the database password and connection string) go only in `backend/.env` on your PC and in Render's dashboard. Never put them in git, chat or screenshots.
- The Supabase **publishable (anon) key** is public by design. It ships inside the app, and Row-Level Security protects the data.
- The online database starts **empty of people and orders**. The price list, promo codes, machines W1–W4 / D1–D3 and the supply items come from the migrations. Demo accounts are never uploaded.

---

## 1. Supabase project (you)

1. Sign up at supabase.com and create a project.
   - **Name:** LabaHub.
   - **Region:** Southeast Asia (Singapore).
   - Set a strong **database password** and keep it in your password manager.
2. Go to **Authentication → Sign In / Providers → Email** and turn off **Confirm email**. This is recommended for the capstone: with it on, every sign-up needs an email link, and the free mailer sends only a few emails per hour.
3. Collect three values. The **Connect** button at the top of the dashboard shows them.

   | Value | Where it goes | Secret? |
   |---|---|---|
   | Project URL (`https://<ref>.supabase.co`) | `SUPABASE_URL` in backend/.env and Render; `EXPO_PUBLIC_SUPABASE_URL` in mobile/eas.json | no |
   | Publishable / anon key | `EXPO_PUBLIC_SUPABASE_ANON_KEY` in mobile/eas.json | no |
   | Connection string: **Session pooler** URI, with `[YOUR-PASSWORD]` replaced | `DATABASE_URL` in backend/.env and Render | **yes** |

4. Copy `backend/.env.example` to `backend/.env` and paste `DATABASE_URL` and `SUPABASE_URL` into it yourself.

## 2. Upload the schema

```powershell
npm run db:migrate
```

The script lists the five migrations and asks before applying anything. It records each one in Supabase's own migration history, so `supabase db push` agrees with it later. Afterwards, the Table Editor shows `services` (8 rows), `promo_codes` (3), `machines` (7) and `supplies` (5, stock 0).

## 3. Code on GitHub (you and Claude)

Render deploys from a Git repository. Git is installed and the project is already committed on this PC (branch `main`), under the author name **LabaHub Capstone Team** with a placeholder email.

1. On github.com, create an account, then an empty **private** repository named `labahub`. Leave "Add a README", .gitignore and license off: the repository must start empty.
2. In GitHub **Settings → Emails**, tick **Keep my email addresses private** and copy the `…@users.noreply.github.com` address it shows.
3. Give Claude that address and the repository's URL. Claude puts the address on the commits (replacing the placeholder) and connects the repository.
4. You run `git push -u origin main`. The first push opens a GitHub sign-in in your browser.

`.gitignore` keeps out `node_modules`, `.env` files, keystores and build output.

## 4. API on Render (you)

1. Sign up at render.com with your GitHub account.
2. Click **New → Blueprint** and choose the `labahub` repository. Render reads [render.yaml](../render.yaml): Singapore region, free plan, Node 24, health check `/api/v1/health`.
3. When asked, enter `DATABASE_URL` and `SUPABASE_URL`, then click **Apply**.
4. When the service shows **Live**, open `https://labahub-api.onrender.com/api/v1/health`. It should answer `{"data":{"status":"ok",…}}`. If that name was taken, Render shows a different URL; use that one in step 5.

Every `git push` redeploys automatically.

## 5. Android app (Claude, with your OK)

1. Put the real values into the `preview` profile of [mobile/eas.json](../mobile/eas.json): the API URL from step 4, plus the Supabase URL and publishable key.
2. Link and build:
   ```powershell
   npx eas-cli@latest init
   npx eas-cli@latest build -p android --profile preview
   ```
   `init` links the project to your Expo account. On the first build, answer **yes** to generating an Android keystore. Expo keeps it safe for you.
3. When the build finishes, Expo shows a link and a QR code for the **APK**. Open it on any Android phone and allow "Install unknown apps" when asked.

## 6. First owner account (you, then Claude)

1. In the installed app, choose **Create an account** with the owner's email.
2. Make that account the Admin:
   ```powershell
   npm run db:make-admin -- owner@your-shop.ph
   ```
3. Sign out and back in to see the Admin tabs. From then on:
   - **Staff:** they create accounts in the app, and the owner sets their role in **Manage → Users & roles**.
   - **Supplies:** they start at 0. Record the opening stock under **Inventory → Restock**.

## 7. iPhones

Choose one:
- **Apple Developer Program ($99/year):** `npx eas-cli@latest build -p ios --profile preview` makes an installable build for registered iPhones. TestFlight is for wider testing.
- **No Apple account:** iPhones keep using **Expo Go**. Point the dev server at the online API and start it with `npx expo start --tunnel`; this works from anywhere, but this PC must be running.
- **EAS Update** (loading the app in Expo Go from Expo's servers, with no PC) is being checked for SDK 58 before we rely on it.

## Changing things later

| Change | What to do |
|---|---|
| API code | `git push`; Render redeploys |
| Database | Add a new numbered file in `supabase/migrations/`, then `npm run db:migrate` |
| App screens | Run a new `eas build` and install the new APK |

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Health check returns 500 | `DATABASE_URL` is wrong. Check the password, and use the **Session pooler** string; Render cannot reach Supabase's direct IPv6 address. |
| `Tenant or user not found` | The pooler user must look like `postgres.<project-ref>`. Copy the string again from **Connect**. |
| Sign-in works but every screen says "Please sign in again" | `SUPABASE_URL` on Render doesn't match the project in the app. |
| The first request after a break is slow | The free Render service is waking up. Wait up to a minute. |
| Sign-up says to check your email | **Confirm email** is still on (step 1.2). |
