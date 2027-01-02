import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { userId, rateKey } from "../app";
import { sql } from "../db";
import { createFollowupSchema, updateFollowupSchema, followupActionSchema } from "../validation";
import {
  createFollowup,
  listFollowups,
  getFollowup,
  updateFollowup,
  deleteFollowup,
  restoreFollowup,
  applyFollowupAction,
  HttpError,
  parseId,
  type FollowupListFilter,
} from "../data/followups";
import { getMessageEvents } from "../data/misc";
import { resolveChannel } from "../channels/integrations";
import { recordInbound } from "../engine/inbound";

const FILTERS = ["active", "scheduled", "paused", "completed", "attention", "all", "deleted"];

export default async function followupRoutes(app: FastifyInstance) {
  app.get("/", async (req) => {
    const q = z
      .object({ filter: z.string().optional(), q: z.string().max(200).optional(), contactId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(500).optional() })
      .parse(req.query);
    const filter = (FILTERS.includes(q.filter ?? "") ? q.filter : "all") as FollowupListFilter;
    return { items: await listFollowups(userId(req), filter, { q: q.q, contactId: q.contactId, limit: q.limit }) };
  });

  // Idempotency-Key: a retried request (flaky mobile network) returns the original response
  // instead of creating a second loop. Keys live 24h.
  app.post("/", { config: { rateLimit: { max: 30, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req, reply) => {
    const uid = userId(req);
    const key = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].slice(0, 100) : null;
    if (key) {
      const [prev] = await sql<{ status_code: number; response: unknown }[]>`
        select status_code, response from idempotency_keys where user_id = ${uid} and key = ${key} and created_at > now() - interval '24 hours'`;
      if (prev) return reply.status(prev.status_code).header("idempotent-replayed", "true").send(prev.response);
    }
    const input = createFollowupSchema.parse(req.body);
    const followup = await createFollowup(uid, input);
    const body = { followup };
    if (key) {
      await sql`insert into idempotency_keys (user_id, key, route, status_code, response)
                values (${uid}, ${key}, 'POST /api/followups', 201, ${sql.json(JSON.parse(JSON.stringify(body)))}) on conflict do nothing`;
    }
    return reply.status(201).send(body);
  });

  app.get("/:id", async (req) => {
    const id = parseId(req.params);
    const data = await getFollowup(userId(req), id);
    if (!data) throw new HttpError(404, "Follow-up not found");
    const events = await getMessageEvents(userId(req), data.messages.map((m) => m.id));
    const modes: Record<string, string> = {};
    for (const c of data.followup.channels) modes[c] = (await resolveChannel(userId(req), c)).mode;
    return { ...data, events, channelModes: modes };
  });

  app.patch("/:id", async (req) => {
    const id = parseId(req.params);
    return { followup: await updateFollowup(userId(req), id, updateFollowupSchema.parse(req.body)) };
  });

  app.delete("/:id", async (req) => {
    const id = parseId(req.params);
    await deleteFollowup(userId(req), id);
    return { ok: true };
  });

  app.post("/:id/restore", async (req) => {
    return { followup: await restoreFollowup(userId(req), parseId(req.params)) };
  });

  app.post("/:id/actions", async (req) => {
    const id = parseId(req.params);
    const { action } = followupActionSchema.parse(req.body);
    return { followup: await applyFollowupAction(userId(req), id, action) };
  });

  /**
   * Mock-mode only: pretend the contact replied, to exercise the reply → complete flow
   * without real credentials. Refused when the channel is live, so it can never fake a
   * real conversation. Stored with is_mock = true and labelled in the UI.
   */
  app.post("/:id/simulate-reply", { config: { rateLimit: { max: 30, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req) => {
    const id = parseId(req.params);
    const { channel, body } = z.object({ channel: z.enum(["whatsapp", "email"]), body: z.string().trim().min(1).max(2000) }).parse(req.body);
    const uid = userId(req);
    const data = await getFollowup(uid, id);
    if (!data) throw new HttpError(404, "Follow-up not found");
    if ((await resolveChannel(uid, channel)).mode !== "mock") throw new HttpError(409, "Simulated replies are only available while this channel is in mock mode");
    const from = channel === "whatsapp" ? data.followup.contact_phone : data.followup.contact_email;
    if (!from) throw new HttpError(422, `Contact has no ${channel === "whatsapp" ? "phone number" : "email"}`);
    return recordInbound({
      channel,
      userIds: [uid],
      fromAddress: from,
      body,
      provider: "mock",
      providerMessageId: `mock_in_${randomUUID()}`,
      replyToMessageIds: data.messages.filter((m) => m.direction === "outbound").map((m) => m.id).slice(-1),
      isMock: true,
    });
  });
}
