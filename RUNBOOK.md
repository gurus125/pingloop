# PingLoop Operator Runbook

## Components
| Process | Command | Scale | Health |
|---|---|---|---|
| API | `node dist/index.js` (image `--target api`) | 1..n, stateless | `/healthz` (liveness), `/readyz` (readiness) |
| Worker | `node dist/worker.js` (same image) | 1..n (leases make it safe) | heartbeat → `/readyz` `checks.worker` |
| Web | `npm start` (image `--target web`) | 1..n, stateless | `/` |
| PostgreSQL | managed or container | 1 primary | `pg_isready` |
| Redis | managed or container | 1 | `redis-cli ping` |

Postgres is the source of truth. Redis holds transient jobs only and can be flushed; the worker's sweep rebuilds work from Postgres.

## Environments (staging vs production)
- Use separate databases, Redis instances, `ENCRYPTION_KEY`s and Meta apps (or at least separate WhatsApp phone numbers) per environment.
- Staging: `ALLOW_MOCK_MODE=true`, real SMTP pointing at a sink (Mailpit/Mailtrap), `AUTH_RATE_LIMIT_PER_MIN` can be raised for test runs.
- Production: `NODE_ENV=production`, https `APP_URL`, `ALLOW_MOCK_MODE=false` once channels are live, `METRICS_TOKEN` set, `REQUIRE_WORKER=true`.
- The API and worker **refuse to start** in production with unsafe config (see the `[config]` log lines).

## Deploy
1. Build images: `docker build --target api …` and `docker build --target web --build-arg BACKEND_URL=https://api.example.com …`.
2. Roll out the **API** first. It applies pending migrations on start (advisory-locked, so several replicas are safe). Set `MIGRATE_ON_START=false` and run `node dist/migrate.js` as a release step if you prefer.
3. Roll out the **worker**. On SIGTERM it finishes in-flight jobs (up to 25 s) and releases its heartbeat.
4. Roll out the **web** app.
5. Verify: `curl https://app.example.com/api/readyz` returns `ok: true` with the new `version`.

Migrations are additive (new tables/columns), so the previous API version keeps working during a rolling deploy.

## Roll back
- Redeploy the previous image tags. Migrations are forward-only and additive, so old code runs on the newer schema.
- Never edit an applied migration file (the runner warns on checksum mismatch); write a new one.

## Backups and restore
- Managed Postgres: enable automated backups plus point-in-time recovery (7–30 days).
- Logical backups as well: `DATABASE_URL=… ./scripts/backup.sh /backups` (cron daily; keeps 14). Copy them off-site.
- Restore into a fresh database:
  ```bash
  createdb pingloop_restore
  pg_restore --no-owner --dbname=postgresql://…/pingloop_restore pingloop-YYYYMMDD.dump
  ```
  Point `DATABASE_URL` at it and restart the API and worker. **Use the same `ENCRYPTION_KEY`**, or stored channel credentials can't be decrypted.
- Test a restore every quarter.

## Rotating secrets
- **ENCRYPTION_KEY**:
  1. Generate a new key.
  2. Set `ENCRYPTION_KEY=<new>` and `ENCRYPTION_KEY_PREVIOUS=<old>` on the API and worker, then deploy.
  3. Run `node dist/admin.js reencrypt-secrets`.
  4. Once it reports 0 remaining, remove `ENCRYPTION_KEY_PREVIOUS`.
- **CRON_SECRET / METRICS_TOKEN / EMAIL_INBOUND_SECRET / WHATSAPP_WEBHOOK_VERIFY_TOKEN**: change them, deploy, and update the caller (the cron service, Prometheus, the inbound provider, or the Meta webhook settings).
- **Sessions**: to force every user to sign in again, run `delete from sessions;`.

## Alerting (Prometheus examples)
```yaml
groups:
  - name: pingloop
    rules:
      - alert: PingLoopWorkerDown
        expr: pingloop_workers_alive == 0
        for: 2m
      - alert: PingLoopBacklog
        expr: pingloop_followups_overdue > 0
        for: 10m
        annotations: { summary: "Due loops aren't being processed (worker/Redis/DB issue)" }
      - alert: PingLoopSendFailures
        expr: sum(pingloop_messages_24h{status="failed",mock="false"}) / clamp_min(sum(pingloop_messages_24h{mock="false"}), 1) > 0.2
        for: 30m
      - alert: PingLoopStuckSending
        expr: pingloop_messages_stuck_sending > 0
        for: 15m
      - alert: PingLoopApi5xx
        expr: sum(rate(pingloop_http_requests_total{status=~"5.."}[5m])) > 0.1
        for: 10m
```
Without Prometheus, point an uptime monitor at `/readyz` (alert on non-200) and watch `overdueTicks` in `/api/health`.

## Incident playbooks
| Symptom | Check | Fix |
|---|---|---|
| Loops not sending | `/readyz` `checks.worker`; worker logs | Restart the worker. If Redis is down, the sweep still delivers (slower). |
| Many `failed` WhatsApp messages with code 190 | Channels page shows a token error | User must paste a new (permanent System User) token. |
| 131047 errors | Outside the 24 h window, no template | User picks an approved template in Settings → Channels. |
| Emails `failed` with `SMTP:` errors | Credentials, provider limits | Fix settings; `node dist/admin.js retry-message <id>` re-queues a specific failed message. |
| Messages stuck in `sending` | `pingloop_messages_stuck_sending` | A crash mid-send. After 10 min they're failed as "outcome unknown" (never silently resent). |
| Webhooks 401 | `webhook_events.error` | App secret / verify token mismatch between Meta and `WHATSAPP_APP_SECRET`. |
| Sudden spike in sends | `audit_log`, `messages` per user | Lower `DAILY_SEND_LIMIT_PER_USER`; suspend the user (`delete from sessions where user_id=…`) and investigate. |

## Useful admin commands
```
node dist/admin.js stats
node dist/admin.js loop <followup-id>
node dist/admin.js retry-message <message-id>
node dist/admin.js reset-password <email> <new-password>
node dist/admin.js verify-email <email>
node dist/admin.js retention
```
(Locally: `npm run admin -- <command>`.)

## Data retention
Hourly in the worker: webhook payloads older than 30 days (`RETAIN_WEBHOOK_EVENTS_DAYS`), per-message events older than 180 days (`RETAIN_MESSAGE_EVENTS_DAYS`), idempotency keys older than 24 h, and expired sessions/tokens are deleted. Messages and loops are kept until the user deletes them or their account.
