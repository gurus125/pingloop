# Testing PingLoop

**178 unit + integration tests and 28 browser end-to-end tests**, all running against **real infrastructure**: PostgreSQL, Redis, Mailpit and GreenMail (IMAP) from `docker-compose.dev.yml`. Only third-party APIs that need credentials are faked: Meta's Graph API, Google OAuth/OIDC/FCM and Have I Been Pwned are replaced by local HTTP servers that follow their documented contracts. CI (`.github/workflows/ci.yml`) runs everything on every push, including e2e against a **production build**.

Start the infrastructure, then apply migrations:

```bash
docker compose -f docker-compose.dev.yml up -d
```

```bash
npm run db:migrate
```

Unit and integration tests (178). They use an isolated `pingloop_test` database:

```bash
npm test
```

The same, with coverage thresholds:

```bash
npm run test:coverage
```

Browser e2e tests (23), including the axe WCAG 2.1 AA checks. This starts `npm run dev` if nothing is running:

```bash
npm run e2e
```

The engine load test (10,000 due loops, 4 workers):

```bash
npx tsx scripts/load-test.ts 10000 4
```

Type-check and lint:

```bash
npm run typecheck
```

```bash
npx eslint src server tests
```

Integration tests run in their own database (`tests/global-setup.ts` creates and migrates `<db>_test`), so a running dev stack can't interfere.

## Results (latest run)
| Suite | Result |
|---|---|
| Unit + integration | 178/178 passing; coverage on server + shared: 82% statements, 70% branches, 85% functions, 87% lines (CI fails below 75/62/78/80) |
| E2E (Playwright, Pixel 7, production build) | 23/23 passing |
| Accessibility (axe, WCAG 2.1 AA, 16 screens) | 0 serious or critical violations |
| Lighthouse mobile (login / landing) | Performance 96 / 94, Accessibility 100 / 98, Best Practices 100, SEO 100 |
| Load test | 10,000 loops → 10,000 messages, **0 duplicates, 0 missed**, ~600 loops/s with 4 workers |
| Backup/restore | `scripts/backup.sh` → `pg_restore` into a fresh DB verified (users, loops, migrations intact) |
| Docker | API image builds and boots (368 MB); web image builds in CI |

## New in this batch
| File | Tests | What it proves |
|---|---|---|
| `soft-delete.test.ts` | 5 | deleted loops stop sending, vanish from lists, counts and history, restore exactly, purge after 30 days, owner-only |
| `imap.test.ts` | 3 | a real IMAP server (GreenMail): an in-thread reply completes the loop, unrelated mail is never stored, UID cursor, failures recorded |
| `oauth.test.ts` | 7 | Google sign-in against a fake OIDC provider (RS256 JWKS, PKCE, nonce, state, audience, expiry, verified-email linking, 2FA, no open redirect); Gmail sending over XOAUTH2 with refreshed tokens; revocation fails clearly |
| `attachments.test.ts` | 9 | byte-sniffed uploads, quota, sandboxed owner-only downloads, WhatsApp media upload/caching/captions/media templates and honest "not attached" notes, email attachments via Mailpit, retention |
| `locale.test.ts` | 2 | language saved at sign-up and via the profile |
| `unit/i18n.test.ts` | 4 | Accept-Language negotiation, interpolation, Hindi plural rules, dictionary completeness and placeholders |

## Integration test files
| File | Tests | Covers |
|---|---|---|
| engine.test.ts | 15 | Scheduling rules, duplicate prevention, deadline/max attempts, pause/resume/cancel, replies, leases; WhatsApp contract (payloads, templates, errors, retries) |
| email-webhooks.test.ts | 9 | Real SMTP to Mailpit, threading, inbound replies; Meta webhooks (signatures, receipts, replay); Resend/Svix; cron |
| auth.test.ts | 19 | Registration/login/lockout/rate limits, reset, change password, verification, email change, security emails, `__Host-` cookie, magic links, API tokens, CSRF, per-user isolation, account deletion |
| mfa.test.ts | 3 | RFC 6238 vectors, enable/login/replay/recovery codes/disable, lockout |
| compliance.test.ts | 12 | STOP opt-out, suppression, RFC 8058 unsubscribe, bounces, daily cap, loop cap, idempotency, verified-before-live, do-not-contact API, audit log |
| hardening.test.ts | 16 | Request IDs, security headers, 404s for bad IDs, CSRF via Sec-Fetch-Site, 413, time zones, password for secrets, breached passwords, OpenAPI, readiness, replay dedupe, SSRF, fail-fast config, log redaction |
| product.test.ts | 11 | Variables, quiet hours and send-now override, deadline clamp, sessions, JSON/CSV export (formula-safe), templates, pagination, dashboard, CSV import, profile |
| whatsapp-advanced.test.ts | 6 | 24 h window auto-template, template listing, read receipts, account errors, quick-reply snooze |
| escalation-webhooks.test.ts | 6 | Channel escalation; outgoing webhooks (outbox triggers, HMAC signatures, retries, test ping, SSRF) |
| ops.test.ts | 5 | Key rotation, metrics auth, crash recovery (stuck sends), Redis loss, retention |
| push.test.ts | 2 | FCM HTTP v1 with a verified service-account JWT, dead-token cleanup |

## Unit: `tests/unit/logic.test.ts` (34 tests) and `product.test.ts` (6 tests)

Pure logic:
- Tick decisions: initial message, then follow-ups; max attempts; deadline beats remaining attempts; nothing sent at the exact deadline; paused loops skip.
- Next-run clamping to the deadline, and the projected timeline.
- Follow-up text selection, exponential backoff with a cap, human-readable intervals, default email subject.
- E.164 phone normalisation (`+91 98765 43210`, `0044…`, rejects local numbers) and validation rules.
- WhatsApp payload shape (no `+`), `X-Hub-Signature-256` verification, parsing non-text inbound messages.
- Email: extracting PingLoop IDs from `References`, stripping quoted replies, parsing addresses, normalising Mailgun form posts, rejecting stale Svix timestamps.

## End-to-end: `tests/e2e/*.spec.ts` (23 tests; Playwright, Pixel 7 plus desktop Chrome)

Runs the real web app, API, worker, Postgres, Redis and Mailpit:
1. Signed-out visitors are redirected to `/login?next=…`.
2. Sign up, sign out, a wrong password shows an error, then sign in.
3. Forgot password → real email in Mailpit → open the link → set a new password → signed in; the link can't be reused; the new password works.
4. **DONE starts a loop → the background worker sends attempt #1** (shown as Simulated) → pause and resume → a simulated reply completes the loop → the dashboard "Completed" count updates.
5. Send the next message now (the follow-up text is used), cancel, delete.
6. Validation: a local number without a country code is rejected.
7. **Live email**: configure SMTP to Mailpit in the UI → Test connection → start an email loop → the email really arrives → the bubble shows *Accepted by mail server*; no simulate box appears for a live channel.
8. WhatsApp live mode without a token is refused.
9. Contacts: add, search, open.
10. History filtered by "Simulated" shows honest labels.
11. Dark mode toggle.
12. Compliance: unverified accounts can't go live; privacy and terms pages are public.
13. Variables preview, and "Follow up again" prefilling the composer.
14. Security page (this device listed, JSON export downloads).
15. Channel escalation (WhatsApp first, email from message #2).
16. Outgoing webhooks (add an endpoint, see the secret once, test ping to a local receiver).
17. Schedule view (projected sends grouped by day).
18. Magic-link sign-in through a real email in Mailpit.
19. Two-factor setup, then sign-in with a TOTP code computed from the shown secret.
20. axe accessibility scans of 5 public screens and 11 app screens.

## Manual checks done during development

- Loops ran autonomously to completion with no browser open: 4 attempts × 2 channels = 8 messages, then `expired (max_attempts)`.
- Mobile layouts reviewed in screenshots (Pixel 7): composer, loop thread, dashboard, landing page. A horizontal-overflow bug in the composer was found and fixed this way.
- The Android connect screen was tested in a browser: an unreachable server shows an error; a reachable one is remembered and opened automatically.
- The debug and release APKs were built; `aapt2 dump badging` confirms the label, package and SDK levels; `apksigner` verifies the release signature.

## Not covered (needs external accounts or hardware)

- Sending through the real Meta WhatsApp Cloud API (needs a WABA, phone number ID and token).
- Resend's live API and its real webhooks (the signature logic is tested with locally generated Svix signatures).
- Running the APK on a device or emulator: this build container has no KVM, so no emulator could run. See the manual test plan in docs/ANDROID.md.
- Push notifications end to end: this needs a Firebase project. The server side is tested against fake OAuth and FCM servers.
