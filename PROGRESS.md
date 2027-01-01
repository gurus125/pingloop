# PingLoop — Progress Log

Status legend: ✅ done and tested · 🟡 done, needs external credentials to verify live · ⬜ not done

## Milestones

### 1. Project foundation ✅
- Next.js 16 (App Router, TypeScript), Tailwind CSS 4 and shadcn/ui (Radix), with a brand theme in light and dark modes.
- Lint-clean under the React Compiler rules, type-checked, and a production build verified.

### 2. Database and authentication ✅
- First built on Supabase; then, **at the user's request, Supabase was removed** and replaced by a
  self-written backend (`server/`, Fastify 5) on plain PostgreSQL.
- Plain SQL migrations with a checksummed, advisory-locked migration runner.
- Own auth: registration, login, logout, password reset by email, change password, email
  verification, account deletion. Passwords hashed with scrypt; hashed session tokens with a sliding 30-day expiry;
  httpOnly cookies plus Bearer tokens; lockout, per-IP rate limits and a CSRF origin check.
- Per-user data isolation is enforced in every query and covered by tests.

### 3. Main UI ✅
- Landing page, auth screens, dashboard (active, due today, overdue, completed, failed messages, totals, upcoming, needs attention),
  loops with tabs (active, scheduled, paused, completed, attention, all) and search, a WhatsApp-style loop thread,
  contacts (list, detail, add, edit, delete), message history with filters, settings (profile, time zone, defaults,
  theme, change password, sign out) and channel setup.
- Mobile-first: bottom tab bar with a central + button, sticky DONE button, safe-area padding; desktop sidebar.

### 4. Follow-up creation ✅
- Composer: contact autocomplete, phone and email, channel (WhatsApp, Email, Both), message bubble, optional
  follow-up text, cadence chips or a custom interval, deadline chips or a date, priority, max messages, scheduled start,
  stop-on-reply, and a **live timeline preview** of when each message will go out.

### 5. Persistent scheduling engine ✅
- BullMQ delayed jobs plus a Postgres sweeper (`FOR UPDATE SKIP LOCKED` leases) plus an HTTP cron fallback.
- Initial send, recurring follow-ups, custom intervals, deadline enforcement, max attempts, pause and resume,
  cancel, complete, send now, edit schedule, duplicate prevention (unique per attempt and channel, commit-then-send),
  retries with exponential backoff, recovery of stuck sends, and failure streaks.
- Verified: loops run to completion with every client closed.

### 6. Message history and task management ✅
- Every attempt and reply is stored with provider IDs, status timestamps, errors, retry counts and an event audit trail.

### 7. WhatsApp integration 🟡
- Official Cloud API client (text and approved templates), credential check, test send, webhook verification,
  signed (`X-Hub-Signature-256`) status and inbound processing, reply matching by `context.id` or number,
  error classification with actionable hints (24-hour window, test-number allow list, expired token…).
- Fully tested against a contract-faithful fake Graph server. **Not yet tested against Meta**, because no credentials are available.

### 8. Email integration ✅ / 🟡
- ✅ SMTP sending verified end to end (Mailpit): subjects, threading headers, HTML and text.
- ✅ Inbound reply webhook (generic JSON, Postmark, Mailgun, SendGrid, Resend inbound) with quote stripping.
- 🟡 Resend API sending and its delivery webhooks: implemented, with signatures tested locally; not run against Resend.

### 9. Webhooks and response tracking ✅
- WhatsApp, inbound email and Resend endpoints are idempotent, logged to `webhook_events`, and statuses only move forward.

### 10. Android APK ✅ (built) / ⬜ (device test)
- Capacitor 9 project, app name PingLoop, adaptive icon and splash (light and dark), hardware back button, status
  bar theming, offline screen, and a first-run "connect to server" screen (or a baked-in URL for production).
- `dist/PingLoop-debug.apk` built; a release build with signing config has been verified.
- ⬜ Not run on a device or emulator: this container has no KVM.

### 11. Testing ✅
- 71 unit and integration tests plus 13 Playwright e2e tests, all passing. See TESTING.md.

### 12. UI and performance polish ✅ (ongoing)
- Fixed mobile horizontal overflow in the composer, double sticky headers, email bubble header wrapping, and
  hydration-safe client values.

## Known limitations / next steps
- WhatsApp and Resend have not been exercised with real credentials.
- APK not tested on hardware.
- Inbound email needs an inbound-webhook provider; IMAP polling is not implemented.
- No push notifications yet (a reply shows up on the next screen refresh, which happens automatically every 8–15 s).
- Rate limiting uses Redis when available, otherwise in-memory (per instance).
