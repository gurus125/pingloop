# Changelog

All notable changes. Versions follow semver; the Android versionCode is derived from the version.

## [0.1.0] - Unreleased
### Added (production batch 6)
- Soft delete with undo: deleted loops stop sending immediately, an Undo toast and a Deleted tab restore the exact previous state for 30 days, then retention purges them.
- IMAP reply polling: replies are read straight from the user's mailbox (UID cursor, thread/contact matching, unrelated mail never stored).
- Sign in with Google (OIDC + PKCE, JWKS-verified ID tokens, verified-email account linking, 2FA respected).
- Gmail / Outlook sending via OAuth: XOAUTH2 for SMTP and IMAP, encrypted refresh token, clear reconnect error on revocation, disconnect.
- Attachments: one JPEG/PNG/PDF (5 MB) per loop, sent with the first message on each channel. WhatsApp media upload with cached IDs, captions, media-header templates outside the 24-hour window, and an honest "not attached" note when Meta's rules prevent it. Email attachments over SMTP and Resend.
- Languages: English and Hindi with typed dictionaries, cookie + profile + Accept-Language, a switcher on the auth pages and in Settings, and `<html lang>`.
- Android: app lock (fingerprint/face/PIN, re-lock after 60 s away, hidden in Recents, FLAG_SECURE) and push registration with a permission card and tap-to-open. Push stays off in builds without Firebase.
### Added
- Follow-up engine: BullMQ + Postgres sweeper + cron fallback; commit-then-send duplicate prevention; retries with backoff; crash recovery.
- WhatsApp Cloud API (text, approved templates, automatic template outside the 24 h window, delivery/read receipts, replies, read marking, account error surfacing).
- Email via SMTP or Resend with threading, signatures, RFC 8058 one-click unsubscribe, bounce suppression, inbound reply webhook.
- Self-written auth: scrypt, hashed sliding sessions (`__Host-` cookie over https), lockout, rate limits, password reset, email verification, email change, security emails, device management.
- Compliance: STOP opt-out, do-not-contact list, daily send cap, open-loop cap, verified email before going live, audit log, data export, account deletion, privacy/terms templates.
- Product: composer with variables and templates, quiet hours and business days, onboarding checklist, replies feed, loops/contacts/history screens, dark mode.
- Ops: structured logs with redaction, request IDs, `/healthz` and `/readyz`, worker heartbeat, Prometheus `/metrics`, admin CLI, encryption key rotation, retention job, slim Docker image, CI.
- Android: Capacitor 9 shell with connect screen, App Links, share target, splash/icons.
