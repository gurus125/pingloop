# PingLoop — Development Plan

> One touch. Every follow-up handled.

## Goal

A user enters a contact, writes a message, picks WhatsApp / Email / both, sets a cadence,
deadline, priority and max attempts, presses **DONE – START FOLLOW-UP**, and the backend
keeps following up — with every client closed — until the contact replies, the deadline
passes, or the attempts run out.

## Architecture

```
 ┌──────────────┐    ┌──────────────────────────┐     ┌──────────────────────┐
 │ Web browser  │    │ Next.js 16 (App Router)   │     │ Supabase             │
 │ Android app  │──▶ │  • pages (RSC)            │──▶  │  • Postgres (truth)  │
 │ (Capacitor   │    │  • REST API /api/*        │     │  • Auth (email/pw)   │
 │  WebView)    │    │  • webhooks (Meta/email)  │     └──────────────────────┘
 └──────────────┘    │  • /api/cron/tick fallback│               ▲
                     └────────────┬─────────────┘               │
                                  │ enqueue                      │
                           ┌──────▼──────┐     jobs    ┌─────────┴────────┐
                           │   Redis     │ ──────────▶ │ Worker (Node,    │──▶ WhatsApp Cloud API
                           │  (BullMQ)   │             │ BullMQ + sweeper)│──▶ SMTP / Resend
                           └─────────────┘             └──────────────────┘
```

* **Single backend for web and Android.** The APK is a Capacitor shell that loads the
  deployed web app (`server.url`), so both share the same API, database, sessions and accounts.
* **Postgres is the source of truth for schedules.** Each follow-up row stores `status`,
  `next_run_at`, `attempts_made`, `lease_until`. Redis only carries transient jobs.
* **Two scheduling paths converge on one idempotent function** (`processFollowup`):
  1. BullMQ delayed `tick` jobs (precise timing),
  2. a Postgres sweep every `SCHEDULER_SWEEP_SECONDS` that leases due rows with
     `FOR UPDATE SKIP LOCKED` (recovers from Redis loss, worker restarts, missed jobs).
  Hosts without a long-running worker can call `/api/cron/tick` (e.g. Vercel Cron).
* **Commit-then-send.** An attempt's message rows are inserted (unique on
  `followup_id, attempt_no, channel`) and `attempts_made` bumped in one transaction
  *before* any provider call, so duplicates are impossible even under concurrent workers.
* **Honest statuses.** Real providers only ever set `sent` on acceptance; `delivered` /
  `read` come exclusively from provider webhooks. Mock mode writes `simulated` and is
  labelled everywhere. Nothing ever fabricates delivery.

## Data model (supabase/migrations)

| table | purpose |
|---|---|
| `profiles` | name, timezone, defaults (auto-created by trigger on signup) |
| `contacts` | name + E.164 phone and/or email, unique per user |
| `followups` | the loop: channels, messages, interval, deadline, priority, max attempts, engine state |
| `messages` | every outbound attempt and inbound reply, provider ids, status timestamps, errors, retries |
| `message_events` | audit trail per message (sending, retry, provider receipts…) |
| `integrations` | per-user channel config (non-secret) + mode `mock`/`live` |
| `integration_secrets` | AES-256-GCM encrypted tokens/passwords; RLS on, no policies |
| `webhook_events` | raw webhook log for debugging/replay |

RLS is enabled on every table (owner-only policies). The server uses a privileged
connection and scopes every query by `user_id`.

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

1. Foundation (Next.js 16, Tailwind 4, shadcn/ui, Supabase local stack, Redis)
2. Schema + RLS + Auth (register, login, logout, password reset)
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
