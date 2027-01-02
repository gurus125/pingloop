// Outgoing webhooks to users' own systems (API-08).
// Triggers write `event_outbox` rows atomically with the change; the sweep fans them out to
// endpoints and delivers with HMAC signatures, retries and SSRF protection.
import { createHmac, randomBytes } from "node:crypto";
import { sql } from "../db";
import { env } from "../env";
import { encryptJson, decryptJson } from "../crypto";
import { vetOutboundHost, UnsafeHostError } from "../net-guard";
import { child } from "../logger";

const log = child("webhooks-out");
export const WEBHOOK_EVENTS = ["reply.received", "loop.closed", "message.failed"] as const;
const MAX_ATTEMPTS = 8;

export function newWebhookSecret() {
  return `plwh_${randomBytes(24).toString("base64url")}`;
}
export function encryptWebhookSecret(secret: string) {
  return encryptJson({ secret });
}

/** Signature header: `t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<body>">` (verify with the endpoint secret). */
export function signWebhook(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}

export async function assertSafeWebhookUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeHostError("Enter a valid URL");
  }
  if (url.username || url.password) throw new UnsafeHostError("URLs with credentials aren't allowed");
  if (env.isProd && url.protocol !== "https:" && process.env.ALLOW_PRIVATE_HOSTS !== "true") throw new UnsafeHostError("Webhook URLs must use https");
  if (!["http:", "https:"].includes(url.protocol)) throw new UnsafeHostError("Only http(s) URLs are supported");
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  await vetOutboundHost(url.hostname.replace(/^\[|\]$/g, ""), port, "https");
  return url;
}

/** Move pending outbox events into per-endpoint deliveries. */
export async function fanOutEvents(limit = 200): Promise<number> {
  return sql.begin(async (tx) => {
    const events = await tx<{ id: number; user_id: string; type: string }[]>`
      select id, user_id, type from event_outbox where processed_at is null order by id limit ${limit} for update skip locked`;
    for (const e of events) {
      await tx`
        insert into webhook_deliveries (endpoint_id, event_id)
        select id, ${e.id} from webhook_endpoints where user_id = ${e.user_id} and enabled and ${e.type} = any(events)
        on conflict do nothing`;
    }
    if (events.length) await tx`update event_outbox set processed_at = now() where id in ${tx(events.map((e) => e.id))}`;
    return events.length;
  });
}

async function deliverOne(d: { id: string; attempts: number; url: string; secret_encrypted: string; endpoint_id: string; event_id: number; type: string; data: unknown; created_at: Date }) {
  const body = JSON.stringify({ id: `evt_${d.event_id}`, type: d.type, created_at: d.created_at.toISOString(), data: d.data });
  let status: number | null = null;
  let error: string | null = null;
  try {
    await assertSafeWebhookUrl(d.url);
    const { secret } = decryptJson<{ secret: string }>(d.secret_encrypted);
    const res = await fetch(d.url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "PingLoop-Webhooks/1", "pingloop-event": d.type, "pingloop-signature": signWebhook(secret, body) },
      body,
      redirect: "manual", // never follow redirects (SSRF)
      signal: AbortSignal.timeout(10_000),
    });
    status = res.status;
    if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (e) {
    error = (e as Error).message;
  }
  const attempts = d.attempts + 1;
  if (!error) {
    await sql`update webhook_deliveries set status = 'sent', attempts = ${attempts}, response_code = ${status}, error = null, updated_at = now() where id = ${d.id}`;
  } else {
    const failed = attempts >= MAX_ATTEMPTS || /not allowed|https|valid URL|credentials/.test(error);
    const delay = Math.min(6 * 3600, 30 * 2 ** (attempts - 1)); // 30s, 1m, 2m … capped at 6h
    await sql`update webhook_deliveries set status = ${failed ? "failed" : "pending"}, attempts = ${attempts}, response_code = ${status},
                     error = ${error.slice(0, 500)}, next_attempt_at = now() + make_interval(secs => ${delay}), updated_at = now() where id = ${d.id}`;
  }
  await sql`update webhook_endpoints set last_status = ${status}, last_error = ${error?.slice(0, 500) ?? null}, last_delivery_at = now() where id = ${d.endpoint_id}`;
  return !error;
}

/** Deliver due webhooks (called from the sweep). */
export async function deliverDueWebhooks(limit = 50): Promise<{ sent: number; failed: number }> {
  const due = await sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      select id from webhook_deliveries where status = 'pending' and next_attempt_at <= now() order by next_attempt_at limit ${limit} for update skip locked`;
    if (!rows.length) return [];
    // Lease: push next_attempt_at out so a parallel sweeper doesn't pick the same rows mid-flight.
    await tx`update webhook_deliveries set next_attempt_at = now() + interval '2 minutes' where id in ${tx(rows.map((r) => r.id))}`;
    return tx<{ id: string; attempts: number; url: string; secret_encrypted: string; endpoint_id: string; event_id: number; type: string; data: unknown; created_at: Date }[]>`
      select d.id, d.attempts, e.url, e.secret_encrypted, d.endpoint_id, d.event_id, o.type, o.data, o.created_at
        from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id join event_outbox o on o.id = d.event_id
       where d.id in ${tx(rows.map((r) => r.id))}`;
  });
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < due.length; i += 10) {
    const results = await Promise.all(due.slice(i, i + 10).map(deliverOne));
    results.forEach((ok) => (ok ? sent++ : failed++));
  }
  if (due.length) log.info({ sent, failed }, "webhook deliveries");
  return { sent, failed };
}
