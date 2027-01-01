# Changelog

All notable changes. Versions follow semver; the Android versionCode is derived from the version.

## [0.1.0] - Unreleased
### Added
- Follow-up engine: BullMQ + Postgres sweeper + cron fallback; commit-then-send duplicate prevention; retries with backoff; crash recovery.
- WhatsApp Cloud API (text, approved templates, automatic template outside the 24 h window, delivery/read receipts, replies, read marking, account error surfacing).
- Email via SMTP or Resend with threading, signatures, RFC 8058 one-click unsubscribe, bounce suppression, inbound reply webhook.
- Self-written auth: scrypt, hashed sliding sessions (`__Host-` cookie over https), lockout, rate limits, password reset, email verification, email change, security emails, device management.
- Compliance: STOP opt-out, do-not-contact list, daily send cap, open-loop cap, verified email before going live, audit log, data export, account deletion, privacy/terms templates.
- Product: composer with variables and templates, quiet hours and business days, onboarding checklist, replies feed, loops/contacts/history screens, dark mode.
- Ops: structured logs with redaction, request IDs, `/healthz` and `/readyz`, worker heartbeat, Prometheus `/metrics`, admin CLI, encryption key rotation, retention job, slim Docker image, CI.
- Android: Capacitor 9 shell with connect screen, App Links, share target, splash/icons.
