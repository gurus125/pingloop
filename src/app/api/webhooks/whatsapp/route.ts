import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { sql } from "@/lib/db";
import { safeEqual } from "@/lib/crypto";
import { parseWhatsAppWebhook, verifyMetaSignature } from "@/lib/channels/whatsapp";
import { findWhatsAppIntegrationsByPhoneNumberId, getSecrets, type WhatsAppSecrets } from "@/lib/channels/integrations";
import { applyStatusUpdate, recordInbound } from "@/lib/engine/inbound";

// Meta webhook verification handshake.
// https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verification-requests
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const mode = p.get("hub.mode");
  const token = p.get("hub.verify_token") ?? "";
  const challenge = p.get("hub.challenge") ?? "";
  const expected = env.waVerifyToken;
  if (mode === "subscribe" && expected && safeEqual(token, expected)) {
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const parsed = parseWhatsAppWebhook(body);
  const phoneIds = [...new Set([...parsed.statuses, ...parsed.messages].map((x) => x.phoneNumberId).filter(Boolean))];

  // Signature: app-level secret from env, or any matching integration's stored App Secret.
  const signature = req.headers.get("x-hub-signature-256");
  const candidates: string[] = [];
  if (env.waAppSecret) candidates.push(env.waAppSecret);
  const integrationsByPhone = new Map<string, string[]>();
  for (const pid of phoneIds) {
    const rows = await findWhatsAppIntegrationsByPhoneNumberId(pid);
    integrationsByPhone.set(pid, rows.map((r) => r.user_id));
    for (const r of rows) {
      const s = await getSecrets<WhatsAppSecrets>(r.id).catch(() => null);
      if (s?.appSecret) candidates.push(s.appSecret);
    }
  }
  const signatureValid = candidates.length ? candidates.some((s) => verifyMetaSignature(raw, signature, s)) : null;

  const [log] = await sql<{ id: number }[]>`
    insert into webhook_events (source, signature_valid, payload) values ('whatsapp', ${signatureValid}, ${sql.json(body as never)})
    returning id`;

  if (signatureValid === false) return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  if (signatureValid === null && process.env.NODE_ENV === "production") {
    await sql`update webhook_events set error = 'No app secret configured; payload ignored' where id = ${log.id}`;
    return NextResponse.json({ error: "app secret not configured" }, { status: 401 });
  }

  const results: string[] = [];
  try {
    for (const s of parsed.statuses) {
      const err = s.errors?.[0];
      const status = ["sent", "delivered", "read", "failed"].includes(s.status) ? (s.status as "sent") : null;
      if (!status) continue;
      const r = await applyStatusUpdate({
        provider: "whatsapp_cloud",
        providerMessageId: s.providerMessageId,
        status,
        at: s.timestamp,
        errorCode: err ? String(err.code) : undefined,
        errorMessage: err ? [err.title ?? err.message, err.error_data?.details].filter(Boolean).join(" — ") : undefined,
      });
      results.push(`status:${s.status}:${r}`);
    }
    for (const m of parsed.messages) {
      const r = await recordInbound({
        channel: "whatsapp",
        userIds: integrationsByPhone.get(m.phoneNumberId) ?? [],
        fromAddress: m.from,
        body: m.text,
        provider: "whatsapp_cloud",
        providerMessageId: m.providerMessageId,
        replyToProviderMessageId: m.contextMessageId,
        receivedAt: m.timestamp,
        senderName: m.profileName,
      });
      results.push(`message:${r.matched ? "matched" : "unmatched"}${r.completedFollowup ? ":completed" : ""}`);
    }
    await sql`update webhook_events set processed = true, error = ${results.join(", ") || null} where id = ${log.id}`;
  } catch (e) {
    await sql`update webhook_events set error = ${(e as Error).message} where id = ${log.id}`;
    // 500 makes Meta retry later; inbound processing is idempotent.
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, results });
}
