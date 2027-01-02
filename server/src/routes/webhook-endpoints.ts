import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { userId, rateKey } from "../app";
import { sql } from "../db";
import { HttpError, parseId } from "../data/followups";
import { UnsafeHostError } from "../net-guard";
import { audit } from "../audit";
import { WEBHOOK_EVENTS, assertSafeWebhookUrl, newWebhookSecret, encryptWebhookSecret, deliverDueWebhooks } from "../engine/outbound-webhooks";

const MAX_ENDPOINTS = 5;

export default async function webhookEndpointRoutes(app: FastifyInstance) {
  app.get("/", async (req) => ({
    items: await sql`
      select e.id, e.url, e.events, e.enabled, e.last_status, e.last_error, e.last_delivery_at, e.created_at,
             (select count(*)::int from webhook_deliveries d where d.endpoint_id = e.id and d.status = 'failed') as failed_deliveries
        from webhook_endpoints e where e.user_id = ${userId(req)} order by e.created_at`,
    events: WEBHOOK_EVENTS,
  }));

  app.post("/", { config: { rateLimit: { max: 10, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req, reply) => {
    const uid = userId(req);
    const b = z.object({ url: z.string().trim().min(8).max(2000), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional() }).parse(req.body);
    try {
      await assertSafeWebhookUrl(b.url);
    } catch (e) {
      if (e instanceof UnsafeHostError) throw new HttpError(422, e.message, { field: "url" });
      throw e;
    }
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from webhook_endpoints where user_id = ${uid}`;
    if (n >= MAX_ENDPOINTS) throw new HttpError(422, `Up to ${MAX_ENDPOINTS} webhook endpoints per account`);
    const secret = newWebhookSecret();
    const [row] = await sql`
      insert into webhook_endpoints (user_id, url, secret_encrypted, events)
      values (${uid}, ${b.url}, ${encryptWebhookSecret(secret)}, ${b.events ?? [...WEBHOOK_EVENTS]})
      returning id, url, events, enabled, created_at`;
    await audit(uid, "webhook_endpoint_created", req, { url: b.url });
    // The signing secret is shown exactly once.
    return reply.status(201).send({ endpoint: row, secret });
  });

  app.delete("/:id", async (req) => {
    const r = await sql`delete from webhook_endpoints where id = ${parseId(req.params)} and user_id = ${userId(req)} returning url`;
    if (!r.length) throw new HttpError(404, "Not found");
    await audit(userId(req), "webhook_endpoint_deleted", req, { url: r[0].url });
    return { ok: true };
  });

  /** Send a signed `ping` event right now and report the result. */
  app.post("/:id/test", { config: { rateLimit: { max: 10, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req) => {
    const id = parseId(req.params);
    const uid = userId(req);
    const [ep] = await sql`select id from webhook_endpoints where id = ${id} and user_id = ${uid}`;
    if (!ep) throw new HttpError(404, "Not found");
    const [evt] = await sql<{ id: number }[]>`
      insert into event_outbox (user_id, type, data, processed_at) values (${uid}, 'ping', ${sql.json({ message: "PingLoop webhook test" })}, now()) returning id`;
    await sql`insert into webhook_deliveries (endpoint_id, event_id) values (${id}, ${evt.id})`;
    await deliverDueWebhooks(20);
    const [d] = await sql<{ status: string; response_code: number | null; error: string | null }[]>`
      select status, response_code, error from webhook_deliveries where endpoint_id = ${id} and event_id = ${evt.id}`;
    return { ok: d.status === "sent", status: d.response_code, error: d.error };
  });

  app.get("/:id/deliveries", async (req) => {
    const id = parseId(req.params);
    const [ep] = await sql`select id from webhook_endpoints where id = ${id} and user_id = ${userId(req)}`;
    if (!ep) throw new HttpError(404, "Not found");
    return {
      items: await sql`
        select d.id, o.type, d.status, d.attempts, d.response_code, d.error, d.created_at, d.updated_at
          from webhook_deliveries d join event_outbox o on o.id = d.event_id
         where d.endpoint_id = ${id} order by d.created_at desc limit 50`,
    };
  });
}
