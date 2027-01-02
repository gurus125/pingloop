# PingLoop — Production Readiness Roadmap

**131 tasks across 14 workstreams.** Priorities:
- **P0**: must have before real users.
- **P1**: should have for launch.
- **P2**: after launch.

Status: `[x]` done · `[~]` partial · `[ ]` open · `[!]` blocked, with the reason given.

## Process

1. **Harden**: security and abuse-prevention P0s first (they're the expensive ones to fix after launch).
2. **Make it observable**: structured logs, request IDs, health/readiness, worker heartbeat, metrics.
3. **Comply**: opt-out/STOP handling, unsubscribe, bounce suppression, send caps, legal pages.
4. **Product P1s**: onboarding, error/loading states, templates, variables, quiet hours, sessions, export.
5. **Channels**: WhatsApp template picker and the 24-hour window, email unsubscribe and bounces.
6. **Ship**: CI pipeline, slim images, migrations in CI, backup/restore runbook.
7. **Mobile**: deep links, share target, rebuild and sign the APK.
8. **Verify**: every batch ends with typecheck, lint, unit + integration + e2e tests, and a commit/push, with PROGRESS.md updated.

---

## 1. Security (SEC)
- [x] SEC-01 P0: Web security headers: CSP, HSTS, Permissions-Policy, frame-ancestors, COOP.
- [x] SEC-02 P0: API security headers, with `Cache-Control: no-store` on all user data and auth responses.
- [x] SEC-03 P0: Fail fast at boot when production config is unsafe (no `ENCRYPTION_KEY`, http `APP_URL`, short `CRON_SECRET`, missing `SMTP_URL`).
- [x] SEC-04 P0: Webhook replay protection: de-duplicate identical webhook deliveries (hash of body + signature).
- [x] SEC-05 P0: SSRF guard: user-supplied SMTP hosts may not resolve to private, loopback or link-local addresses in production.
- [x] SEC-06 P1: Encryption-key rotation: key ID in the ciphertext (`v2`), plus `ENCRYPTION_KEY_PREVIOUS` for decrypt and a re-encrypt command.
- [x] SEC-07 P1: Active sessions: list devices and revoke one or all others (API + UI).
- [x] SEC-08 P2: Re-authentication (password prompt) before changing channel credentials.
- [x] SEC-09 P0: Tight per-route body limits; reject oversized payloads early.
- [x] SEC-10 P1: Security audit log (login, failed login, password change/reset, session revoke, integration change).
- [x] SEC-11 P0: `npm audit`: fix or document every high/critical advisory.
- [x] SEC-12 P2: Optional breached-password check (HIBP k-anonymity), off by default.
- [x] SEC-13 P0: Redact secrets from logs (authorization, cookie, tokens, passwords, SMTP credentials).
- [x] SEC-14 P1: Review constant-time comparisons and input length limits for every token and secret.
- [x] SEC-15 P0: Per-user rate limits on creating loops and on test sends (spam prevention).
- [x] SEC-16 P0: Daily send cap and max active loops per user (configurable).
- [x] SEC-17 P1: Require a verified email before switching any channel to Live.
- [x] SEC-18 P2: Two-factor authentication (TOTP) with recovery codes.
- [x] SEC-19 P0: Stricter CSRF: also check `Sec-Fetch-Site`; reject cross-site cookie writes that lack an Origin.
- [x] SEC-20 P1: `__Host-` cookie prefix in production.

## 2. Follow-up engine (ENG)
- [x] ENG-01 P0: Graceful worker shutdown: finish in-flight jobs, release leases.
- [x] ENG-02 P1: Quiet hours: never send inside the user's do-not-disturb window (their time zone); defer to the window's end.
- [x] ENG-03 P1: Optional business-days-only cadence (skip Saturday/Sunday).
- [x] ENG-04 P0: Opt-out: a reply of STOP / UNSUBSCRIBE (and common variants) stops every loop to that contact and blocks future sends.
- [x] ENG-05 P1: Suppression list per user (opted-out numbers, hard-bounced emails) enforced at send time.
- [x] ENG-06 P1: `Idempotency-Key` on POST /followups so retried mobile requests can't create duplicates.
- [x] ENG-07 P1: Failed-job visibility: surface permanently failed jobs and their reasons.
- [x] ENG-08 P0: Worker heartbeat in the DB; readiness reports a stale or missing worker.
- [x] ENG-09 P1: Message variables: `{{name}}`, `{{first_name}}` rendered per contact (with a preview).
- [x] ENG-10 P2: Channel escalation (e.g. WhatsApp first, email after N attempts).
- [x] ENG-11 P1: Time-zone-correct deadline and start pickers, with the zone shown explicitly.
- [x] ENG-12 P1: Per-provider throughput limiter (BullMQ limiter) to respect WhatsApp tiers and SMTP limits.
- [x] ENG-13 P1: Jitter on retries and sweeps to avoid a thundering herd.
- [x] ENG-14 P2: Bulk import (CSV of contacts and messages → loops).
- [x] ENG-15 P1: Duplicate / "follow up again" from any loop.

## 3. Database (DB)
- [x] DB-01 P0: Statement and idle-in-transaction timeouts; pool sizing per process.
- [x] DB-02 P0: Check hot queries with EXPLAIN (due sweep, lists, history); add missing indexes.
- [x] DB-03 P1: Retention job: purge `webhook_events` older than 30 days and `message_events` older than 180 days (configurable).
- [x] DB-04 P1: Backup and restore runbook + `pg_dump` script.
- [x] DB-05 P0: Migration 002 for the new features (opt-outs, audit log, idempotency, heartbeat, quiet hours, templates).
- [x] DB-06 P2: Soft delete with undo for loops.
- [x] DB-07 P1: Demo seed script.
- [x] DB-08 P1: Cursor pagination for history and loop lists.

## 4. API (API)
- [x] API-01 P0: Request IDs (`x-request-id`) in every response and log line; consistent error envelope.
- [x] API-02 P1: OpenAPI document served at `/api/docs.json`.
- [x] API-03 P1: Document the API versioning and deprecation policy.
- [x] API-04 P1: Data export (GDPR): `GET /api/account/export` returns all of the user's data as JSON.
- [x] API-05 P1: CSV export of message history.
- [x] API-06 P2: Personal API tokens (scoped) for automations.
- [x] API-07 P0: Validate IANA time zones server-side.
- [x] API-08 P2: Outgoing webhooks to the user's systems (loop completed, reply received).
- [x] API-09 P1: Consistent 404 for malformed IDs (no 500s); fuzz the endpoints.
- [x] API-10 P1: Graceful handling of `BACKEND_URL` downtime in the web app (friendly error page, not a crash).

## 5. Authentication and account (AUTH)
- [x] AUTH-01 P1: "Verify your email" banner with resend.
- [x] AUTH-02 P1: Change email address with re-verification.
- [x] AUTH-03 P1: Delete-account UI (password-confirmed).
- [x] AUTH-04 P2: Sign in with Google.
- [x] AUTH-05 P1: Password strength meter on signup, reset and change.
- [x] AUTH-06 P1: Security emails: password changed, new sign-in.
- [x] AUTH-07 P1: Show password toggle on all password fields.
- [x] AUTH-08 P2: Magic-link sign-in.

## 6. WhatsApp (WA)
- [x] WA-01 P0: Fetch approved templates from the WABA API and pick from a list in Settings.
- [x] WA-02 P1: Templates with several variables (contact name + message).
- [x] WA-03 P1: Track the 24-hour customer-service window per contact; auto-use the template outside it.
- [x] WA-04 P1: Handle account-level webhook errors and surface them on the Channels page.
- [x] WA-05 P2: Media attachments (image/PDF).
- [x] WA-06 P1: Mark inbound messages as read through the API.
- [x] WA-07 P1: Show phone-number quality rating and messaging tier.
- [x] WA-08 P1: Step-by-step Meta setup guide in the app (test number → production number).
- [x] WA-09 P2: Quick-reply buttons ("Done ✅" / "Later") that complete or snooze the loop.

## 7. Email (EM)
- [x] EM-01 P0: One-click unsubscribe (RFC 8058 `List-Unsubscribe` + `List-Unsubscribe-Post`) plus a footer link.
- [x] EM-02 P0: Hard bounce / complaint → suppress the address and fail the loop with a clear reason.
- [x] EM-03 P1: Per-user email signature.
- [x] EM-04 P2: IMAP polling for replies (no inbound provider needed).
- [x] EM-05 P1: SPF/DKIM/DMARC deliverability guide.
- [x] EM-06 P2: Gmail / Outlook OAuth sending.
- [x] EM-07 P1: Email preview in the composer.

## 8. Frontend and product (UI)
- [x] UI-01 P0: Styled error boundaries (`error.tsx`, `global-error.tsx`) and a 404 page.
- [x] UI-02 P0: Route loading skeletons (`loading.tsx`) for every app screen.
- [x] UI-03 P1: Onboarding checklist on the dashboard (verify email, connect a channel, first loop).
- [x] UI-04 P1: Optimistic pause/resume with rollback on error.
- [x] UI-05 P1: Saved message templates (reuse in the composer).
- [x] UI-06 P1: Duplicate-loop action in the loop menu (uses ENG-15).
- [x] UI-07 P1: Unsaved-changes guard on the composer.
- [x] UI-08 P1: Desktop keyboard shortcuts (`n` = new, `/` = search, `g h` = home).
- [x] UI-09 P1: Replies inbox on the dashboard (latest replies across loops).
- [x] UI-10 P2: Calendar view of scheduled sends.
- [x] UI-11 P0: Privacy policy and terms pages (required by Meta app review and Play Store).
- [x] UI-12 P1: PWA offline page + service worker for installability.
- [x] UI-13 P1: Absolute timestamps on hover/long-press; show the time zone.
- [x] UI-14 P1: Pull-to-refresh on mobile lists.
- [x] UI-15 P1: "Load more" pagination on history and loops.
- [x] UI-16 P1: Quiet-hours and business-days settings UI.
- [x] UI-17 P1: Variable chips (`{{first_name}}`) in the composer with a live preview.

## 9. Accessibility and internationalisation (A11Y)
- [x] A11Y-01 P1: Automated axe checks in the e2e suite.
- [x] A11Y-02 P1: Keyboard/focus audit; labels on every icon button.
- [x] A11Y-03 P1: Colour-contrast audit (WCAG AA) in both themes.
- [x] A11Y-04 P1: `prefers-reduced-motion` support.
- [x] A11Y-05 P2: i18n framework (English, Hindi). Typed dictionaries, cookie + profile + Accept-Language, `<html lang>`; main screens translated (docs/I18N.md). Hindi needs a native-speaker review.

## 10. Performance (PERF)
- [x] PERF-01 P1: Lighthouse mobile audit (target ≥ 90 performance/accessibility/best practices).
- [x] PERF-02 P1: Bundle analysis; lazy-load dialogs and heavy components.
- [x] PERF-03 P1: Slow-query logging (> 200 ms) on the API.
- [x] PERF-04 P2: Load test: 10,000 loops due at once, no duplicates and bounded latency.

## 11. Operations and observability (OPS)
- [x] OPS-01 P0: Structured JSON logs (pino) with request IDs and redaction, for the API and the worker.
- [x] OPS-02 P0: `/healthz` (liveness) and `/readyz` (readiness: DB, Redis, migrations, worker heartbeat).
- [x] OPS-03 P1: Prometheus `/metrics` (sends by channel/status, failures, queue depth, due backlog, HTTP latency), protected by a token.
- [x] OPS-04 P1: Optional error tracking hook (`SENTRY_DSN`).
- [x] OPS-05 P1: Alerting guide (worker down, backlog growing, failure spike).
- [x] OPS-06 P0: CI (GitHub Actions): typecheck, lint, unit+integration with Postgres/Redis/Mailpit services, web build, e2e.
- [x] OPS-07 P1: Slim production images (compiled server bundle, production dependencies only).
- [x] OPS-08 P1: Versioning + CHANGELOG; version shown in the health check and Settings.
- [x] OPS-09 P1: Admin CLI (create user, reset password, inspect/retry a loop, purge).
- [x] OPS-10 P1: Staging vs production configuration guide.

## 12. Testing (TEST)
- [x] TEST-01 P0: Isolate integration tests from a running dev worker (dedicated test database).
- [x] TEST-02 P1: Coverage report with thresholds in CI.
- [x] TEST-03 P1: Chaos tests: kill the worker mid-send, flush Redis → no duplicates, no lost loops.
- [x] TEST-04 P1: Webhook contract fixtures taken from Meta/Resend documentation.
- [x] TEST-05 P1: Tests for every new P0/P1 feature (opt-out, caps, quiet hours, variables, sessions, export).

## 13. Android (AND)
- [!] AND-01 P1: Run on an emulator/device. **Blocked here: no KVM.** Manual test plan written in docs/ANDROID.md.
- [~] AND-02 P1: Push notifications on reply (Capacitor Push + FCM). Built on both sides: token registration, permission card, tap opens the loop; guarded so builds without Firebase never register. **Activate with your `google-services.json` + `FCM_SERVICE_ACCOUNT_JSON`.** Not tested end to end against a real Firebase project.
- [x] AND-03 P1: Android App Links (open `/loops/:id` from emails and notifications).
- [x] AND-04 P1: Automate version bumps; signing via CI secrets.
- [x] AND-05 P1: Play Store listing assets (icon 512, feature graphic, screenshots), Data safety form notes.
- [x] AND-06 P1: Share target: share text from any app into the composer.
- [x] AND-07 P1: Keyboard-resize and back-gesture behaviour; safe areas on gesture-nav devices.
- [x] AND-08 P2: Biometric app lock (fingerprint/face/PIN, re-lock after 60 s away, covered in Recents, FLAG_SECURE). Web flow tested in e2e with a stand-in plugin; native prompt needs a device check.
- [x] AND-09 P1: Rebuild the debug APK after these changes; verify its manifest.

## 14. Documentation and legal (DOC)
- [x] DOC-01 P1: Operator runbook (deploy, roll back, restore, rotate keys, incident checklist).
- [x] DOC-02 P1: Compliance notes (WhatsApp Business Policy opt-in requirements, CAN-SPAM/GDPR basics).
- [x] DOC-03 P1: Architecture decision records (own backend, Postgres as truth, commit-then-send).
- [x] DOC-04 P1: Keep README, PROGRESS, TESTING and this roadmap current after each batch.
