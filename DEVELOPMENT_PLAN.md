# PingLoop — Development Plan

> One touch. Every follow-up handled.

## Goal

A user enters a contact, writes a message, picks WhatsApp / Email / both, sets a cadence,
deadline, priority and max attempts, presses **DONE – START FOLLOW-UP**, and the backend
keeps following up — with every client closed — until the contact replies, the deadline
passes, or the attempts run out.

## Architecture

```
 ┌──────────────┐     ┌──────────────────────┐  /api/* proxy  ┌──────────────────────────┐
 │ Web browser  │ ──▶ │ Next.js 16 (web/UI)  │ ─────────────▶ │ PingLoop API (Fastify)   │
 │ Android app  │     │ server components +  │                │ • own auth (scrypt,       │
 │ (Capacitor   │     │ client components    │                │   sessions, reset email)  │
 │  WebView)    │     └──────────────────────┘                │ • REST: loops, contacts…  │
 └──────────────┘                                             │ • webhooks (Meta, email)  │
                                                              │ • /api/cron/tick fallback │
                                                              └──────┬─────────┬─────────┘
                                                                     │         │ enqueue
                                                            ┌────────▼───┐ ┌───▼────┐   jobs   ┌────────────────┐
                                                            │ PostgreSQL │ │ Redis  │ ───────▶ │ Worker (BullMQ │──▶ WhatsApp Cloud API
                                                            │  (truth)   │◀┤(BullMQ)│          │ + PG sweeper)  │──▶ SMTP / Resend
                                                            └────────────┘ └────────┘          └────────────────┘
```

* **Own backend, no BaaS.** `server/` is a standalone Fastify + TypeScript API that owns
  authentication, all business logic, webhooks and scheduling. It talks to any PostgreSQL.
* **Single backend for web and Android.** The Next.js app proxies `/api/*` to the API, so the
  browser and the Capacitor WebView are same-origin with it and use the same httpOnly session
  cookie. Native/API clients can use `Authorization: Bearer <token>` (`returnToken: true` on login).
* **Auth.** Passwords hashed with scrypt (N=2^15); opaque 256-bit session tokens stored only as
  SHA-256 hashes, sliding 30-day expiry; single-use hashed tokens for password reset (60 min) and
  email verification (48 h); account lockout after 10 failures; per-IP rate limits; CSRF guard
  (cookie-authenticated writes must come from an allowed Origin; SameSite=Lax cookies).
* **Postgres is the source of truth for schedules.** Each follow-up row stores `status`,
  `next_run_at`, `attempts_made`, `lease_until`. Redis only carries transient jobs.
* **Two scheduling paths converge on one idempotent function** (`processFollowup`):
  1. BullMQ delayed `tick` jobs (precise timing),
  2. a Postgres sweep every `SCHEDULER_SWEEP_SECONDS` that leases due rows with
     `FOR UPDATE SKIP LOCKED` (recovers from Redis loss, worker restarts, missed jobs).
  Hosts without a long-running worker can call `/api/cron/tick`.
* **Commit-then-send.** An attempt's message rows are inserted (unique on
  `followup_id, attempt_no, channel`) and `attempts_made` bumped in one transaction
  *before* any provider call, so duplicates are impossible even under concurrent workers.
* **Honest statuses.** Real providers only ever set `sent` on acceptance; `delivered` /
  `read` come exclusively from provider webhooks. Mock mode writes `simulated` and is
  labelled everywhere. Nothing ever fabricates delivery.

## Data model (server/migrations)

| table | purpose |
|---|---|
| `users` | email (citext, unique), scrypt password hash, verification, lockout counters |
| `sessions` | SHA-256 of session tokens, expiry, user agent / IP |
| `auth_tokens` | single-use password-reset / email-verify token hashes |
| `profiles` | name, timezone, defaults (created at registration) |
| `contacts` | name + E.164 phone and/or email, unique per user |
| `followups` | the loop: channels, messages, interval, deadline, priority, max attempts, engine state |
| `messages` | every outbound attempt and inbound reply, provider ids, status timestamps, errors, retries |
| `message_events` | audit trail per message (sending, retry, provider receipts…) |
| `integrations` | per-user channel config (non-secret) + mode `mock`/`live` |
| `integration_secrets` | AES-256-GCM encrypted tokens/passwords; never returned by the API |
| `webhook_events` | raw webhook log for debugging/replay |

Only the API touches the database, and every query is scoped by the authenticated `user_id`
(cross-user access returns 404 — covered by tests). Migrations are plain SQL applied by
`server/src/migrate.ts` (checksummed, advisory-locked).

## Engine rules

* Tick at `next_run_at`: deadline reached → `expired(deadline)`; attempts exhausted →
  `expired(max_attempts)`; else send attempt *n+1* (initial message first, follow-up text afterwards).
* Next run = send time + interval, clamped to the deadline. After the final attempt the loop
  waits one more interval (or until the deadline) for a reply, then expires.
* Pause/cancel/complete/reply stop queued sends (re-checked right before the provider call).
* Transient provider errors retry with exponential backoff (30s, 60s, 120s; max 3);
  permanent errors fail the message. A first attempt failing on every channel, or three
  failed attempts in a row, marks the loop `failed`.
* A reply (WhatsApp webhook, inbound email webhook, or simulated in mock mode) completes the
  loop when *stop on reply* is on.
* Messages stuck in `sending` for 10 minutes (worker crash) are failed as "outcome unknown".

## Build order (followed)

1. Foundation (Next.js 16, Tailwind 4, shadcn/ui, PostgreSQL, Redis, Mailpit)
2. Schema + own Auth in the Fastify API (register, login, logout, password reset, verification)
   — the first iteration used Supabase; it was replaced by the self-written backend on request.
3. Engine (schedule rules, claim/process/deliver, BullMQ worker, sweeper, cron fallback)
4. Channels (WhatsApp Cloud API client + templates, SMTP/Resend email, mock mode)
5. Webhooks (Meta verify + signed receipts/replies, inbound email, Resend events)
6. UI (dashboard, composer, loops, loop thread, contacts, history, settings, channels)
7. Android (Capacitor 9 shell, icons, splash, back button, status bar, offline screen)
8. Tests (unit, DB integration, webhook routes, browser e2e) and polish

## Future work

* Per-contact opt-out / quiet hours; business-hours-only sending.
* Inbound email via IMAP polling (for mailboxes without an inbound webhook provider).
* WhatsApp template picker fetched from the WABA (`/message_templates`).
* Push notifications on reply (Capacitor Push + FCM).
* Team workspaces and shared contacts.
