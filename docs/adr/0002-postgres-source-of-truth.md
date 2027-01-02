# ADR 0002 — Postgres is the source of truth for schedules

**Context:** Follow-ups must keep running when every client is closed, and survive restarts or a Redis loss.

**Decision:** Each loop's schedule state (`status`, `next_run_at`, `attempts_made`, `lease_until`) lives in Postgres. BullMQ delayed jobs provide precise timing, but a sweeper leases due rows with `FOR UPDATE SKIP LOCKED` every few seconds and re-enqueues them. Hosts without a worker can drive the same logic through `/api/cron/tick`.

**Consequences:**
- Redis can be flushed with no lost schedules (covered by a chaos test).
- Several workers are safe: leases plus row locks serialise per-loop processing.
- Timing precision falls back to the sweep interval if Redis is down.
