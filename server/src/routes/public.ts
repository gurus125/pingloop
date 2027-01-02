import type { FastifyInstance } from "fastify";
import formbody from "@fastify/formbody";
import { HttpError } from "../data/followups";
import { parseUnsubscribeToken, suppress, stopLoopsForAddress, findSuppression } from "../engine/suppression";
import { sql } from "../db";

function mask(email: string) {
  const [u, d] = email.split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
}

/** Public, unauthenticated endpoints (unsubscribe links in emails). */
export default async function publicRoutes(app: FastifyInstance) {
  await app.register(formbody); // mail clients POST "List-Unsubscribe=One-Click" as a form

  app.get("/unsubscribe", async (req) => {
    const token = String((req.query as Record<string, string>).token ?? "");
    const parsed = parseUnsubscribeToken(token);
    if (!parsed) throw new HttpError(400, "This unsubscribe link is invalid.");
    const [sender] = await sql<{ full_name: string | null }[]>`select full_name from profiles where id = ${parsed.userId}`;
    const already = await findSuppression(parsed.userId, "email", parsed.email);
    return { ok: true, email: mask(parsed.email), sender: sender?.full_name ?? null, unsubscribed: !!already };
  });

  // RFC 8058 one-click (mail clients) and the confirmation button on /unsubscribe.
  app.post("/unsubscribe", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const token = String((req.query as Record<string, string>).token ?? (req.body as Record<string, string> | undefined)?.token ?? "");
    const parsed = parseUnsubscribeToken(token);
    if (!parsed) throw new HttpError(400, "This unsubscribe link is invalid.");
    const [u] = await sql`select 1 from users where id = ${parsed.userId}`;
    if (!u) return { ok: true }; // sender's account is gone: nothing will be sent anyway
    await suppress(parsed.userId, "email", parsed.email, "unsubscribe");
    const stopped = await stopLoopsForAddress(parsed.userId, "email", parsed.email, "unsubscribed");
    return { ok: true, stopped };
  });
}
