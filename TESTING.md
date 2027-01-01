# Testing PingLoop

Three layers, all running against **real infrastructure**: PostgreSQL, Redis and Mailpit from
`docker-compose.dev.yml`. Nothing is mocked except the Meta Graph API, which requires credentials. The
WhatsApp client is tested against a local HTTP server that speaks the documented Graph API contract.

```bash
docker compose -f docker-compose.dev.yml up -d
```

```bash
npm run db:migrate
```

Unit and integration tests (71):

```bash
npm test
```

Browser end-to-end tests (13). This starts `npm run dev` if nothing is listening on port 3000:

```bash
npm run e2e
```

Type-check the web app and the server:

```bash
npm run typecheck
```

Lint:

```bash
npx eslint src server tests
```

> Stop `npm run worker` before `npm test`. The integration tests drive the engine directly, and a
> running worker can race them for the same due rows. This is harmless to data, because processing is
> idempotent, but a test can then see `skipped` instead of `sent`. The e2e tests, by contrast, **need** the worker.

## Unit: `tests/unit/logic.test.ts` (33 tests)

Pure logic:
- Tick decisions: initial message, then follow-ups; max attempts; deadline beats remaining attempts; nothing sent at the exact deadline; paused loops skip.
- Next-run clamping to the deadline, and the projected timeline.
- Follow-up text selection, exponential backoff with a cap, human-readable intervals, default email subject.
- E.164 phone normalisation (`+91 98765 43210`, `0044…`, rejects local numbers) and validation rules.
- WhatsApp payload shape (no `+`), `X-Hub-Signature-256` verification, parsing non-text inbound messages.
- Email: extracting PingLoop IDs from `References`, stripping quoted replies, parsing addresses, normalising Mailgun form posts, rejecting stale Svix timestamps.

## Integration: `tests/integration/*` (38 tests, real Postgres)

**Engine (`engine.test.ts`)**
- Mock mode: the initial message is sent and recorded as `simulated` with no `delivered_at`; the next run is exactly one interval later; the second attempt uses the follow-up text.
- Duplicate prevention: three concurrent `processFollowup` calls produce exactly one attempt; double delivery sends once.
- An identical follow-up created twice within 2 minutes is rejected.
- Deadline expiry with nothing sent after it; next run clamped to the deadline; max attempts followed by a final wait, then expiry.
- Pause blocks sends; resuming an overdue loop makes it due immediately; cancel stops already-queued messages.
- A reply completes the loop, and webhook retries are de-duplicated.
- Parallel sweepers never double-claim (`FOR UPDATE SKIP LOCKED` lease).
- Live WhatsApp against the fake Graph server: exact request URL, auth header and body; template payload; permanent error `131047` fails the message with a template hint and fails the loop; a transient `503` is retried with backoff and then succeeds; replies are matched by `context.id`.

**Email and webhooks (`email-webhooks.test.ts`)**, all over HTTP through Fastify `inject()`
- **Real SMTP to Mailpit**: the email arrives with the `Message-ID <pl-{id}@domain>`; the follow-up carries `In-Reply-To`; an inbound Postmark-style reply is matched, has its quoted text stripped and completes the loop.
- An unreachable SMTP server leads to a retry, never a fake "sent".
- WhatsApp webhook: the verify handshake accepts only the right token; a bad signature gets 401; a signed payload moves the message to delivered, then read, records the reply and completes the loop; Meta's retries cause no duplicates; failure statuses are recorded with error codes.
- Resend webhook: invalid Svix signatures are rejected; `email.delivered` maps to `delivered`.
- Cron endpoint: requires the secret and processes due loops inline.

**Auth and authorization (`auth.test.ts`)**
- Registration sets an httpOnly, SameSite=Lax cookie; `/me` works; the password is stored as a scrypt hash.
- Verification email, with a single-use token.
- Duplicate emails (case-insensitive), weak passwords and invalid emails are rejected.
- Login with the right password only; identical errors for unknown accounts (no enumeration); Bearer tokens; only token hashes are stored.
- Logout invalidates the session server-side; lockout after 10 failures; per-IP rate limit (production default of 10/min).
- Password reset: email sent, also delivered over SMTP to Mailpit; single-use token; every other session signed out; old password rejected.
- Forgot-password returns the same response for unknown emails.
- Changing the password requires the current one and keeps the current device signed in.
- Every API route returns 401 without a session.
- CSRF: cookie-authenticated writes from a foreign `Origin` get 403.
- **Per-user isolation**: user B gets 404 on user A's loop for read, action and delete, and sees an empty list.
- Account deletion removes the user's data.

## End-to-end: `tests/e2e/app.spec.ts` (Playwright, Pixel 7 plus desktop Chrome)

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

## Manual checks done during development

- Loops ran autonomously to completion with no browser open: 4 attempts × 2 channels = 8 messages, then `expired (max_attempts)`.
- Mobile layouts reviewed in screenshots (Pixel 7): composer, loop thread, dashboard, landing page. A horizontal-overflow bug in the composer was found and fixed this way.
- The Android connect screen was tested in a browser: an unreachable server shows an error; a reachable one is remembered and opened automatically.
- The debug and release APKs were built; `aapt2 dump badging` confirms the label, package and SDK levels; `apksigner` verifies the release signature.

## Not covered (needs external accounts or hardware)

- Sending through the real Meta WhatsApp Cloud API (needs a WABA, phone number ID and token).
- Resend's live API and its real webhooks (the signature logic is tested with locally generated Svix signatures).
- Running the APK on a device or emulator: this build container has no KVM, so no emulator could run.
