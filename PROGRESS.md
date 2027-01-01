# PingLoop — Progress

Detailed task tracking lives in [PRODUCTION_ROADMAP.md](PRODUCTION_ROADMAP.md): **122 of 131 tasks done, 1 partial (push: needs Firebase), 1 blocked (device testing: no KVM), 7 open (all P2)**. Every P0 and every unblocked P1 is done.

## Milestones
| # | Milestone | Status |
|---|---|---|
| 1 | Foundation: Next.js 16, Tailwind 4, shadcn/ui, light/dark | ✅ |
| 2 | Own backend (Fastify + PostgreSQL) and own auth; Supabase replaced on request | ✅ |
| 3 | UI: dashboard, composer, loops, thread, schedule, contacts, history, settings, channels | ✅ |
| 4 | Follow-up engine: BullMQ + Postgres sweeper + cron; commit-then-send; retries; crash recovery | ✅ (load-tested: 10k loops, 0 duplicates) |
| 5 | WhatsApp Cloud API: text, templates, auto-template outside 24 h, receipts, replies, read marking, quick replies | ✅ code and contract tests · 🟡 not run against Meta (needs credentials) |
| 6 | Email: SMTP (verified with real delivery) and Resend; threading, unsubscribe, bounces, inbound replies | ✅ SMTP · 🟡 Resend live API untested |
| 7 | Security: CSP, CSRF, SSRF, rate limits, lockout, 2FA, magic links, API tokens, key rotation, audit log | ✅ |
| 8 | Compliance: STOP opt-out, suppression list, send caps, verified-before-live, export/delete, legal templates | ✅ |
| 9 | Ops: JSON logs, request IDs, healthz/readyz, heartbeat, Prometheus, alerts, admin CLI, backups, runbook | ✅ |
| 10 | CI: typecheck, lint, audit, tests with coverage, production-build e2e, Docker builds | ✅ green on GitHub |
| 11 | Android: Capacitor 9 APK with connect screen, App Links, share target; release signing verified | ✅ built · ⬜ not run on a device (no KVM here) |
| 12 | Push notifications | 🟡 server done and tested; app needs your Firebase project |
| 13 | Accessibility and performance: axe WCAG 2.1 AA clean; Lighthouse 94–100 | ✅ |

## Open items (P2 / external)
- Needs your accounts or hardware: device testing of the APK; push in the app (Firebase); Sign in with Google and Gmail/Outlook OAuth sending (OAuth apps); real Meta/Resend traffic.
- Not started: media attachments on WhatsApp, IMAP reply polling, i18n (Hindi), biometric app lock, soft delete with undo.
