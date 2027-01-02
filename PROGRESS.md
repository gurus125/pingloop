# PingLoop — Progress

Detailed task tracking lives in [PRODUCTION_ROADMAP.md](PRODUCTION_ROADMAP.md): **129 of 131 tasks done**. One is partial: push is built but needs your Firebase project to switch on. One is blocked: running on a device/emulator, since this container has no KVM.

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

## Open items
- **Needs your accounts or hardware:**
  - running the APK on a real device;
  - switching push on (`google-services.json` + `FCM_SERVICE_ACCOUNT_JSON`);
  - Google/Microsoft OAuth client IDs for Google sign-in and Gmail/Outlook sending (Gmail's restricted scope also needs Google verification);
  - real Meta/Resend traffic.
- **Review:** the Hindi translation should be checked by a native speaker before launch.
