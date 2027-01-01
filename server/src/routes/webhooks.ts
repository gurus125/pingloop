import type { FastifyInstance } from "fastify";
import formbody from "@fastify/formbody";
import multipart from "@fastify/multipart";
import { env } from "../env";
import { sql } from "../db";
import { safeEqual } from "../crypto";
import { parseWhatsAppWebhook, verifyMetaSignature } from "../channels/whatsapp";
import { findWhatsAppIntegrationsByPhoneNumberId, getSecrets, markIntegrationStatus, resolveChannel, type WhatsAppSecrets } from "../channels/integrations";
import { markWhatsAppRead, quickReplyIntent } from "../channels/whatsapp";
import { normalizeInboundEmail } from "../channels/inbound-email";
import { verifySvixSignature } from "../channels/email";
import { applyStatusUpdate, recordInbound } from "../engine/inbound";
import { sha256 } from "../auth/tokens";

/**
 * Log a webhook delivery. Replays of an identical body that was already processed are
 * reported as duplicates (and acknowledged without work); a failed earlier attempt is retried.
 */
async function logWebhook(source: string, raw: string, payload: unknown, signatureValid: boolean | null) {
  const hash = sha256(`${source}:${raw}`);
  const [row] = await sql<{ id: number }[]>`
    insert into webhook_events (source, signature_valid, payload, body_hash)
    values (${source}, ${signatureValid}, ${sql.json((payload ?? {}) as never)}, ${hash})
    on conflict (source, body_hash) where body_hash is not null do nothing
    returning id`;
  if (row) return { id: row.id, duplicate: false };
  const [prev] = await sql<{ id: number; processed: boolean }[]>`select id, processed from webhook_events where source = ${source} and body_hash = ${hash}`;
  return { id: prev.id, duplicate: prev.processed };
}

const RESEND_MAP: Record<string, "sent" | "delivered" | "read" | "failed" | undefined> = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.opened": "read",
  "email.bounced": "failed",
  "email.complained": "failed",
  "email.failed": "failed",
};

export default async function webhookRoutes(app: FastifyInstance) {
  // ---- WhatsApp Cloud API --------------------------------------------------
  // Verification handshake: https://developers.facebook.com/docs/graph-api/webhooks/getting-started
  app.get("/whatsapp", async (req, reply) => {
    const q = req.query as Record<string, string>;
    const expected = env.waVerifyToken;
    if (q["hub.mode"] === "subscribe" && expected && safeEqual(q["hub.verify_token"] ?? "", expected)) {
      return reply.type("text/plain").send(q["hub.challenge"] ?? "");
    }
    return reply.status(403).type("text/plain").send("Forbidden");
  });

  app.post("/whatsapp", async (req, reply) => {
    const raw = req.rawBody ?? "";
    const body = req.body;
    const parsed = parseWhatsAppWebhook(body);
    const phoneIds = [...new Set([...parsed.statuses, ...parsed.messages].map((x) => x.phoneNumberId).filter(Boolean))];

    // Signature: app-level secret from env, or any matching integration's stored App Secret.
    const candidates: string[] = env.waAppSecret ? [env.waAppSecret] : [];
    const owners = new Map<string, string[]>();
    for (const pid of phoneIds) {
      const rows = await findWhatsAppIntegrationsByPhoneNumberId(pid);
      owners.set(pid, rows.map((r) => r.user_id));
      for (const r of rows) {
        const s = await getSecrets<WhatsAppSecrets>(r.id).catch(() => null);
        if (s?.appSecret) candidates.push(s.appSecret);
      }
    }
    const signature = req.headers["x-hub-signature-256"] as string | undefined;
    const valid = candidates.length ? candidates.some((s) => verifyMetaSignature(raw, signature ?? null, s)) : null;
    if (valid === false) {
      await sql`insert into webhook_events (source, signature_valid, payload, error) values ('whatsapp', false, ${sql.json((body ?? {}) as never)}, 'invalid signature')`;
      return reply.status(401).send({ error: "invalid signature" });
    }
    const log = await logWebhook("whatsapp", raw, body, valid);
    if (log.duplicate) return { ok: true, duplicate: true };
    if (valid === null && env.isProd) {
      await sql`update webhook_events set error = 'No app secret configured; payload ignored' where id = ${log.id}`;
      return reply.status(401).send({ error: "app secret not configured" });
    }

    const results: string[] = [];
    try {
      for (const s of parsed.statuses) {
        if (!["sent", "delivered", "read", "failed"].includes(s.status)) continue;
        const err = s.errors?.[0];
        const r = await applyStatusUpdate({
          provider: "whatsapp_cloud",
          providerMessageId: s.providerMessageId,
          status: s.status as "sent",
          at: s.timestamp,
          errorCode: err ? String(err.code) : undefined,
          errorMessage: err ? [err.title ?? err.message, err.error_data?.details].filter(Boolean).join(" — ") : undefined,
        });
        results.push(`status:${s.status}:${r}`);
      }
      for (const e of parsed.errors) {
        for (const integ of await findWhatsAppIntegrationsByPhoneNumberId(e.phoneNumberId)) {
          await markIntegrationStatus(integ.id, false, `WhatsApp reported error ${e.code}: ${e.title}`);
        }
        results.push(`account_error:${e.code}`);
      }
      for (const m of parsed.messages) {
        const r = await recordInbound({
          channel: "whatsapp",
          userIds: owners.get(m.phoneNumberId) ?? [],
          fromAddress: m.from,
          body: m.text,
          provider: "whatsapp_cloud",
          providerMessageId: m.providerMessageId,
          replyToProviderMessageId: m.contextMessageId,
          receivedAt: m.timestamp,
          senderName: m.profileName,
          quickReply: quickReplyIntent(m),
        });
        results.push(`message:${r.matched ? "matched" : "unmatched"}${r.completedFollowup ? ":completed" : ""}`);
        // Blue ticks for the contact (best effort, doesn't affect processing).
        if (r.matched && !r.duplicate && process.env.WHATSAPP_MARK_READ !== "false") {
          for (const uid of owners.get(m.phoneNumberId) ?? []) {
            const ch = await resolveChannel(uid, "whatsapp").catch(() => null);
            if (ch?.mode === "live" && ch.type === "whatsapp" && ch.creds.phoneNumberId === m.phoneNumberId) {
              await markWhatsAppRead(ch.creds, m.providerMessageId).catch(() => false);
              break;
            }
          }
        }
      }
      await sql`update webhook_events set processed = true, error = ${results.join(", ") || null} where id = ${log.id}`;
    } catch (e) {
      await sql`update webhook_events set error = ${(e as Error).message} where id = ${log.id}`;
      return reply.status(500).send({ error: "processing failed" }); // Meta retries; processing is idempotent
    }
    return { ok: true, results };
  });

  // ---- Resend delivery events ---------------------------------------------
  app.post("/email/resend", async (req, reply) => {
    const secret = env.resendWebhookSecret;
    if (!secret) return reply.status(503).send({ error: "RESEND_WEBHOOK_SECRET not configured" });
    const raw = req.rawBody ?? "";
    const valid = verifySvixSignature(
      raw,
      { id: (req.headers["svix-id"] as string) ?? null, timestamp: (req.headers["svix-timestamp"] as string) ?? null, signature: (req.headers["svix-signature"] as string) ?? null },
      secret,
    );
    const body = (req.body ?? {}) as { type?: string; created_at?: string; data?: { email_id?: string; bounce?: { message?: string } } };
    if (!valid) {
      await sql`insert into webhook_events (source, signature_valid, payload, error) values ('resend', false, ${sql.json(body as never)}, 'invalid signature')`;
      return reply.status(401).send({ error: "invalid signature" });
    }
    const log = await logWebhook("resend", raw, body, true);
    if (log.duplicate) return { ok: true, duplicate: true };
    const status = RESEND_MAP[body.type ?? ""];
    const id = body.data?.email_id;
    if (!status || !id) return { ok: true, ignored: body.type };
    const r = await applyStatusUpdate({
      provider: "resend",
      providerMessageId: id,
      status,
      at: body.created_at ? new Date(body.created_at) : new Date(),
      errorCode: status === "failed" ? body.type : undefined,
      errorMessage: status === "failed" ? (body.data?.bounce?.message ?? `Resend reported ${body.type}`) : undefined,
    });
    await sql`update webhook_events set processed = true, error = ${r === "unknown_message" ? "unknown message" : null} where id = ${log.id}`;
    return { ok: true, result: r };
  });

  // ---- Inbound email (own scope so form/multipart parsing only applies here) ----
  await app.register(async (inbound) => {
    await inbound.register(formbody);
    await inbound.register(multipart, { attachFieldsToBody: "keyValues", limits: { fileSize: 1, files: 0 } });
    inbound.post("/email/inbound", { bodyLimit: 5 * 1024 * 1024 }, async (req, reply) => {
      const secret = env.emailInboundSecret;
      const given = ((req.query as Record<string, string>)?.secret ?? (req.headers["x-pingloop-secret"] as string) ?? "").toString();
      if (!secret || !safeEqual(given, secret)) return reply.status(401).send({ error: "Unauthorized" });
      const payload = (req.body ?? {}) as Record<string, unknown>;
      const log = await logWebhook("email_inbound", req.rawBody ?? JSON.stringify(payload), payload, true);
      if (log.duplicate) return { ok: true, duplicate: true };
      const mail = normalizeInboundEmail(payload);
      if (!mail) {
        await sql`update webhook_events set error = 'could not parse sender' where id = ${log.id}`;
        return reply.status(422).send({ error: "Could not parse sender" });
      }
      const owners = mail.to.length
        ? await sql<{ user_id: string }[]>`
            select user_id from integrations
             where type = 'email' and (lower(config ->> 'fromEmail') in ${sql(mail.to)} or lower(config ->> 'replyTo') in ${sql(mail.to)})`
        : [];
      const r = await recordInbound({
        channel: "email",
        userIds: owners.map((o) => o.user_id),
        fromAddress: mail.from,
        toAddress: mail.to[0] ?? null,
        subject: mail.subject,
        body: mail.text,
        provider: "smtp",
        providerMessageId: mail.messageId,
        replyToMessageIds: mail.replyToIds,
        senderName: mail.fromName,
      });
      await sql`update webhook_events set processed = true, error = ${r.matched ? null : "no matching contact"} where id = ${log.id}`;
      return { ok: true, ...r };
    });
  });
}
