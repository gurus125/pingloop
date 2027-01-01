import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { userId } from "../app";
import { createFollowupSchema, updateFollowupSchema, followupActionSchema } from "../validation";
import {
  createFollowup,
  listFollowups,
  getFollowup,
  updateFollowup,
  deleteFollowup,
  applyFollowupAction,
  HttpError,
  type FollowupListFilter,
} from "../data/followups";
import { getMessageEvents } from "../data/misc";
import { resolveChannel } from "../channels/integrations";
import { recordInbound } from "../engine/inbound";

const FILTERS = ["active", "scheduled", "paused", "completed", "attention", "all"];
const idParam = z.object({ id: z.uuid("Not found") });

export default async function followupRoutes(app: FastifyInstance) {
  app.get("/", async (req) => {
    const q = z
      .object({ filter: z.string().optional(), q: z.string().max(200).optional(), contactId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(500).optional() })
      .parse(req.query);
    const filter = (FILTERS.includes(q.filter ?? "") ? q.filter : "all") as FollowupListFilter;
    return { items: await listFollowups(userId(req), filter, { q: q.q, contactId: q.contactId, limit: q.limit }) };
  });

  app.post("/", async (req, reply) => {
    const input = createFollowupSchema.parse(req.body);
    const followup = await createFollowup(userId(req), input);
    return reply.status(201).send({ followup });
  });

  app.get("/:id", async (req) => {
    const { id } = idParam.parse(req.params);
    const data = await getFollowup(userId(req), id);
    if (!data) throw new HttpError(404, "Follow-up not found");
    const events = await getMessageEvents(userId(req), data.messages.map((m) => m.id));
    const modes: Record<string, string> = {};
    for (const c of data.followup.channels) modes[c] = (await resolveChannel(userId(req), c)).mode;
    return { ...data, events, channelModes: modes };
  });

  app.patch("/:id", async (req) => {
    const { id } = idParam.parse(req.params);
    return { followup: await updateFollowup(userId(req), id, updateFollowupSchema.parse(req.body)) };
  });

  app.delete("/:id", async (req) => {
    const { id } = idParam.parse(req.params);
    await deleteFollowup(userId(req), id);
    return { ok: true };
  });

  app.post("/:id/actions", async (req) => {
    const { id } = idParam.parse(req.params);
    const { action } = followupActionSchema.parse(req.body);
    return { followup: await applyFollowupAction(userId(req), id, action) };
  });

  /**
   * Mock-mode only: pretend the contact replied, to exercise the reply → complete flow
   * without real credentials. Refused when the channel is live, so it can never fake a
   * real conversation. Stored with is_mock = true and labelled in the UI.
   */
  app.post("/:id/simulate-reply", async (req) => {
    const { id } = idParam.parse(req.params);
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
