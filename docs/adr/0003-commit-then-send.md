# ADR 0003 — Commit the attempt, then send

**Context:** A duplicate follow-up is worse than a delayed one. Crashes and duplicate jobs must not resend.

**Decision:** Processing an attempt first commits, in one transaction, the message rows (unique on `followup_id, attempt_no, channel`) and the bumped `attempts_made`. Delivery then claims each message (`queued → sending`) before calling the provider. Messages left in `sending` after a crash are failed as "outcome unknown" after 10 minutes and are never auto-resent.

**Consequences:**
- At-most-once delivery per attempt and channel, even with concurrent workers or replayed jobs.
- In the rare crash-mid-send case the user sees an explicit "unknown" failure and can retry deliberately (`admin retry-message`).
- Statuses are honest: `sent` means accepted by the provider; `delivered`/`read` only come from provider webhooks; mock mode is `simulated`.
