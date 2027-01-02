import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { userId } from "../app";
import { sql } from "../db";
import { HttpError, parseId } from "../data/followups";
import { normalizePhone } from "../phone";
import { suppress } from "../engine/suppression";
import { audit } from "../audit";

/** Do-not-contact list: opted-out numbers, unsubscribed and bounced emails, manual blocks. */
export default async function suppressionRoutes(app: FastifyInstance) {
  app.get("/", async (req) => ({
    items: await sql`select id, channel, address, reason, detail, created_at from suppressions where user_id = ${userId(req)} order by created_at desc limit 1000`,
  }));

  app.post("/", async (req, reply) => {
    const b = z.object({ channel: z.enum(["whatsapp", "email"]), address: z.string().trim().min(3).max(254) }).parse(req.body);
    const address = b.channel === "whatsapp" ? normalizePhone(b.address) : b.address.toLowerCase();
    if (!address) throw new HttpError(422, "Use international format, e.g. +91 98765 43210");
    await suppress(userId(req), b.channel, address, "manual");
    return reply.status(201).send({ ok: true });
  });

  // Removing an entry is only appropriate when the contact has opted back in.
  app.delete("/:id", async (req) => {
    const id = parseId(req.params);
    const [row] = await sql<{ channel: string; address: string; reason: string }[]>`
      delete from suppressions where id = ${id} and user_id = ${userId(req)} returning channel, address, reason`;
    if (!row) throw new HttpError(404, "Not found");
    await audit(userId(req), "suppression_removed", req, row);
    return { ok: true };
  });
}
