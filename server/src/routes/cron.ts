import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../env";
import { safeEqual } from "../crypto";
import { sweep } from "../engine/core";
import { purgeExpired } from "../auth/sessions";
import { pollAllMailboxes } from "../channels/imap";

// Fallback scheduler for hosts without a long-running worker (cron service, uptime pinger,
// GitHub Actions…). Auth: "Authorization: Bearer <CRON_SECRET>" or ?secret=<CRON_SECRET>.
export default async function cronRoutes(app: FastifyInstance) {
  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    const secret = env.cronSecret;
    if (!secret) return reply.status(503).send({ error: "CRON_SECRET is not configured" });
    const header = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const query = ((req.query as Record<string, string>)?.secret ?? "").toString();
    if (!safeEqual(header, secret) && !safeEqual(query, secret)) return reply.status(401).send({ error: "Unauthorized" });
    const result = await sweep({ inline: true, limit: 25 });
    const imap = await pollAllMailboxes().catch(() => ({ mailboxes: 0, matched: 0 }));
    await purgeExpired().catch(() => {});
    return { ok: true, ...result, imap };
  };
  app.get("/tick", handler);
  app.post("/tick", handler);
}
