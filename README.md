# PingLoop

**One touch. Every follow-up handled.**

Enter a phone number or email, write a message, choose WhatsApp, Email or both, set how often to
follow up, a deadline, a priority and a maximum number of messages, then press
**DONE – START FOLLOW-UP**. PingLoop's backend sends the first message and keeps following up on
schedule, even with every browser and phone closed, until the contact replies, the deadline passes
or the attempts run out.

- **Web app**: Next.js 16, React 19, Tailwind CSS 4, shadcn/ui. Mobile-first, light and dark modes.
- **Backend**: a self-written Node.js API (Fastify 5, TypeScript) with its own authentication.
- **Database**: PostgreSQL (plain SQL migrations).
- **Scheduler**: BullMQ on Redis, plus a Postgres sweeper as a safety net, plus an HTTP cron fallback.
- **Channels**: the official Meta WhatsApp Business Cloud API, and email over SMTP or the Resend API. Both have a clearly labelled mock mode.
- **Android**: a Capacitor 9 shell that uses the same backend and the same accounts.
- **Production hardening** (see [PRODUCTION_ROADMAP.md](PRODUCTION_ROADMAP.md), 129 of 131 tasks done):
  - **Account security**: 2FA (TOTP), magic-link sign-in, personal API tokens, device sessions, email change, and security emails.
  - **Compliance**: STOP opt-out, one-click unsubscribe and bounce suppression, send caps, an audit log, data export and account deletion.
  - **Operations**: a nonce-based CSP, SSRF guards, Prometheus metrics, a slim 368 MB API image, CI with e2e tests against a production build, and WCAG 2.1 AA checks.
  - **Product**: quiet hours, message variables, channel escalation, outgoing webhooks, CSV import and a schedule view.

See [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) for the architecture, [PROGRESS.md](PROGRESS.md) for status and
[TESTING.md](TESTING.md) for the test strategy.

---

## Repository layout

```
server/                 Backend (Fastify API + worker)
  migrations/           Plain SQL migrations (001_init.sql)
  src/index.ts          API entry: runs migrations, then listens on API_PORT
  src/worker.ts         Background worker (BullMQ + Postgres sweeper)
  src/app.ts            Fastify app: parsers, CORS, rate limits, auth hook, routes
  src/auth/             Passwords (scrypt), sessions, reset/verify tokens
  src/routes/           auth, followups, contacts, messages/dashboard/profile, integrations, webhooks, cron
  src/engine/           Scheduling engine (claim → process → deliver), inbound replies, queue
  src/channels/         WhatsApp Cloud API, SMTP/Resend email, inbound email parsing, integrations
  src/data/             SQL data access (always scoped by user)
shared/                 Pure code used by both sides (schedule rules, types)
src/                    Next.js web app (UI only; talks to the API)
  app/(auth)/           login, signup, forgot/reset password, verify email
  app/(app)/            dashboard, new (composer), loops, loops/[id], contacts, history, settings
  lib/api.ts            Server-side API client (forwards the session, revives dates)
capacitor.config.ts     Android shell configuration
android/                Generated Android project (Gradle)
mobile-shell/           Bundled connect and offline screens for the Android app
dist/PingLoop-debug.apk Installable debug APK
tests/                  unit, integration (real Postgres + Mailpit), e2e (Playwright)
```

## Quick start (local)

Requirements: Node 22+, Docker, and Node 24 only if you run the Capacitor CLI.

```bash
npm install
```

```bash
cp .env.example .env.local
```

Set `ENCRYPTION_KEY` in `.env.local`. You can generate one with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Start Postgres, Redis and Mailpit (the local email catcher):

```bash
docker compose -f docker-compose.dev.yml up -d
```

Create the tables:

```bash
npm run db:migrate
```

Start the API (port 4000), the worker and the web app (port 3000) together:

```bash
npm run dev
```

Open http://localhost:3000 and create an account. Password-reset and verification emails land in
Mailpit at http://localhost:8025.

Individual processes: `npm run dev:api`, `npm run worker`, `npm run dev:web`.

### Mock mode vs live

Until you connect a channel under **Settings → Channels**, it runs in **mock mode**. Messages are
recorded as *"Simulated — not sent"*, nobody receives anything, and no delivery status is ever
invented. In mock mode each loop shows a *simulate reply* box so you can exercise the
reply-completes-the-loop flow. It is refused for live channels.

## Connecting WhatsApp (official Cloud API)

1. In [Meta for Developers](https://developers.facebook.com/), create an app, add the **WhatsApp** product, and note the
   **Phone number ID**. Create a **permanent System User access token** with `whatsapp_business_messaging`.
2. In PingLoop, go to **Settings → Channels → WhatsApp → Live**, enter the Phone number ID and the token, then press Save and **Test connection**.
3. Webhooks: set the callback URL to `{APP_URL}/api/webhooks/whatsapp` and the verify token to `WHATSAPP_WEBHOOK_VERIFY_TOKEN`,
   and subscribe to the **messages** field. Set `WHATSAPP_APP_SECRET`, or store the app secret in the
   integration, so payload signatures are verified.
4. **The 24-hour rule.** WhatsApp only allows free-form text within 24 hours of the contact's last message. For
   cold follow-ups, create an approved template whose body has one variable (`{{1}}`) and enable
   **Send as approved template**. Your message fills the variable.

Delivery receipts (`sent → delivered → read`) and replies arrive through the webhook. Statuses only move forward.
Error `131047` (outside the 24-hour window) is reported with a hint to enable templates.

## Connecting email

- **SMTP**: any provider (Gmail or Google Workspace with an app password, Outlook, SES, Postmark, Mailgun…). PingLoop only claims
  *"Accepted by mail server"*. SMTP cannot confirm delivery.
- **Resend**: set an API key. For delivered, bounced and opened statuses, add a Resend webhook to
  `{APP_URL}/api/webhooks/email/resend` and set `RESEND_WEBHOOK_SECRET`.
- **Replies**: route inbound mail from Postmark, Mailgun, SendGrid Inbound Parse, Resend Inbound or Cloudflare Email Workers
  to `{APP_URL}/api/webhooks/email/inbound?secret=EMAIL_INBOUND_SECRET`. Replies are matched through
  the `Message-ID`/`In-Reply-To` thread headers PingLoop sets (`<pl-{messageId}@domain>`), or by the sender's address. Quoted
  history is stripped.

## API overview

All endpoints are JSON under `/api`. Authenticate with the `pl_session` cookie (web and Android) or
`Authorization: Bearer <token>` (native clients: pass `"returnToken": true` to login or register).

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/logout` | Account and session |
| GET | `/api/auth/me` | Current user and profile |
| POST | `/api/auth/forgot-password` · `/reset-password` · `/change-password` | Passwords |
| POST | `/api/auth/verify-email` · `/resend-verification` | Email verification |
| DELETE | `/api/auth/account` | Delete the account and all its data |
| GET/POST | `/api/followups` | List (filter=active, scheduled, paused, completed, attention, all) / create |
| GET/PATCH/DELETE | `/api/followups/:id` | Detail (messages, events, channel modes) / edit schedule / delete |
| POST | `/api/followups/:id/actions` | `pause`, `resume`, `cancel`, `complete`, `send_now` |
| POST | `/api/followups/:id/simulate-reply` | Mock mode only |
| GET/POST/GET/PUT/DELETE | `/api/contacts[/:id]` | Contacts |
| GET | `/api/messages` | History (filter by channel, status, direction, q) |
| GET | `/api/dashboard` · `/api/stats` | Home-screen data |
| GET/PUT | `/api/profile` | Name, time zone, defaults |
| GET · PUT · POST | `/api/integrations` · `/:type` · `/:type/test` | Channel configuration and tests |
| GET/POST | `/api/webhooks/whatsapp` | Meta verification and events |
| POST | `/api/webhooks/email/inbound` · `/email/resend` | Email replies and delivery events |
| GET/POST | `/api/cron/tick` | Fallback scheduler (`Authorization: Bearer CRON_SECRET`) |
| GET | `/api/health` | Database, Redis and queue health; `overdueTicks` reveals a stopped worker |

### API stability
The API is consumed by this web app and the Android shell, which are deployed together, so breaking changes are allowed but are called out in CHANGELOG.md. For third-party clients: fields are only added, never renamed or removed, within a minor version; a breaking change would ship under `/api/v2` with `/api` kept for at least 90 days.

## Operations
See [RUNBOOK.md](RUNBOOK.md) (deploy, rollback, backups, key rotation, alerting, incidents), [SECURITY.md](SECURITY.md), [docs/COMPLIANCE.md](docs/COMPLIANCE.md), [docs/WHATSAPP_SETUP.md](docs/WHATSAPP_SETUP.md), [docs/EMAIL_DELIVERABILITY.md](docs/EMAIL_DELIVERABILITY.md), [docs/ANDROID.md](docs/ANDROID.md) and the architecture decisions in [docs/adr](docs/adr).

## Deploying the website (public URL)

You need: PostgreSQL, Redis, one API process, one worker process, and the web app.

**Option A: one VPS with Docker (simplest).**

```bash
cp .env.example .env
```

Fill in `APP_URL`, `ENCRYPTION_KEY`, `CRON_SECRET`, `SMTP_URL` and the WhatsApp values, then start everything:

```bash
docker compose up -d --build
```

Put a reverse proxy with TLS (Caddy or nginx) in front of `web:3000`. The web app proxies `/api` to
the API container, so webhooks also work at `https://your-domain/api/webhooks/...`.

**Option B: managed services.**

| Piece | Suggested host | Notes |
|---|---|---|
| PostgreSQL | Neon, Railway, Render, RDS | Set `DATABASE_URL` (a pooler URL with port 6543/pgbouncer is detected automatically) |
| Redis | Upstash, Railway, Redis Cloud | `REDIS_URL` (`rediss://` supported) |
| API | Railway, Render, Fly.io | `docker build --target api`; start with `npm run start:api` (runs migrations) |
| Worker | Same host as the API | Same image; command `npm run worker` |
| Web | Vercel, or any Node host | Set `BACKEND_URL` to the API URL **at build time** |

Without a worker, for example on serverless-only hosting, schedule `GET /api/cron/tick` every minute with
`Authorization: Bearer $CRON_SECRET`. `vercel.json` already declares this cron, and minute-level crons need a paid Vercel plan.
Processing is idempotent, so running both the worker and the cron is safe.

## Android APK

An installable debug build is in **`dist/PingLoop-debug.apk`**: package `app.pingloop.mobile`,
minSdk 26, targetSdk 37.

- On first launch it asks for your server URL (for example `https://app.yourdomain.com`, or `http://192.168.1.20:3000`
  for a dev machine on the same Wi-Fi), checks that it's reachable and remembers it. You can change it under **Settings → App server**.
- The hardware back button navigates back, and exits from the root tabs. The status bar follows the theme, and there is a splash screen plus an
  offline screen.

### Rebuild the debug APK

Requirements: JDK 21, the Android SDK (platform 37, build-tools 37) and Node 24 for the Capacitor CLI.

```bash
npx cap sync android
```

```bash
cd android && ./gradlew assembleDebug
```

The output is `android/app/build/outputs/apk/debug/app-debug.apk`.

### Release APK or AAB

1. Create a keystore once, and keep it safe: losing it means you can't update the app.

```bash
keytool -genkeypair -v -keystore pingloop-release.jks -alias pingloop -keyalg RSA -keysize 2048 -validity 10000
```

2. Create `android/keystore.properties`. It is gitignored; never commit it.

```
storeFile=/absolute/path/pingloop-release.jks
storePassword=…
keyAlias=pingloop
keyPassword=…
```

3. Bake in your production URL, so the app opens straight into it with no connect screen:

```bash
CAP_SERVER_URL=https://app.yourdomain.com npx cap sync android
```

4. Build. The signed output is `android/app/build/outputs/apk/release/app-release.apk` (minified, about 2 MB).

```bash
cd android && ./gradlew assembleRelease
```

For the Play Store, use `./gradlew bundleRelease` instead, which produces an `.aab`.

Bump `versionCode` and `versionName` in `android/app/build.gradle` for each release. Release builds should use
HTTPS. The `CAP_SERVER_URL` mode only allows cleartext for `http://` URLs.

## Scripts

| Script | What it does |
|---|---|
| `npm run admin -- <cmd>` | Operator CLI: stats, seed-demo, loop, retry-message, reset-password, reencrypt-secrets… |
| `npm run build:server` | Bundle the API/worker into `dist-server/` (used by the Docker image) |
| `npm run test:coverage` | Tests with coverage thresholds |
| `npx tsx scripts/load-test.ts 10000 4` | Engine load test (isolated test DB) |
| `./scripts/backup.sh` | pg_dump backup with rotation |
| `npm run dev` | API, worker and web together (concurrently) |
| `npm run db:migrate` | Apply SQL migrations |
| `npm run start:api` / `npm run worker` | Production API and worker |
| `npm run build` / `npm start` | Build and serve the web app |
| `npm test` | Unit and integration tests (needs the dev Docker stack) |
| `npm run e2e` | Playwright browser tests (starts `npm run dev` if needed) |
| `npm run typecheck` | Type-check the web app and the server |
| `npm run android:sync` · `android:apk` · `android:release` | Capacitor and Gradle |
