import { sql } from "./db";

/**
 * Data retention (DB-03). Configurable via env; set to 0 to keep forever.
 *   RETAIN_WEBHOOK_EVENTS_DAYS (default 30)   raw webhook payloads
 *   RETAIN_MESSAGE_EVENTS_DAYS (default 180)  per-message audit events
 * Idempotency keys are kept 24h; soft-deleted loops are purged after their 30-day restore window.
 * Live messages and loops are never auto-deleted.
 */
export async function runRetention() {
  const webhookDays = Number(process.env.RETAIN_WEBHOOK_EVENTS_DAYS ?? 30);
  const eventDays = Number(process.env.RETAIN_MESSAGE_EVENTS_DAYS ?? 180);
  const out = { webhookEvents: 0, messageEvents: 0, idempotencyKeys: 0, deletedLoops: 0 };
  if (webhookDays > 0)
    out.webhookEvents = (await sql`delete from webhook_events where created_at < now() - make_interval(days => ${webhookDays})`).count;
  if (eventDays > 0)
    out.messageEvents = (await sql`delete from message_events where created_at < now() - make_interval(days => ${eventDays})`).count;
  out.idempotencyKeys = (await sql`delete from idempotency_keys where created_at < now() - interval '24 hours'`).count;
  // Soft-deleted loops are purged (with their messages) once the 30-day restore window has passed.
  out.deletedLoops = (await sql`delete from followups where deleted_at < now() - interval '30 days'`).count;
  return out;
}
