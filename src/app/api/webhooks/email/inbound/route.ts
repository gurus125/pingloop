import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { sql } from "@/lib/db";
import { safeEqual } from "@/lib/crypto";
import { normalizeInboundEmail } from "@/lib/channels/inbound-email";
import { recordInbound } from "@/lib/engine/inbound";

// Inbound email replies. Point your provider's inbound route here:
//   POST {APP_URL}/api/webhooks/email/inbound?secret=EMAIL_INBOUND_SECRET
// Accepts JSON (generic, Postmark, Resend email.received) or form posts (Mailgun, SendGrid).
export async function POST(req: Request) {
  const secret = env.emailInboundSecret;
  const given = new URL(req.url).searchParams.get("secret") ?? req.headers.get("x-pingloop-secret") ?? "";
  if (!secret || !safeEqual(given, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let payload: Record<string, unknown>;
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) payload = await req.json();
  else {
    const form = await req.formData();
    payload = {};
    for (const [k, v] of form.entries()) if (typeof v === "string") payload[k] = v;
  }

  const [log] = await sql<{ id: number }[]>`
    insert into webhook_events (source, signature_valid, payload) values ('email_inbound', true, ${sql.json(payload as never)}) returning id`;

  const mail = normalizeInboundEmail(payload);
  if (!mail) {
    await sql`update webhook_events set error = 'could not parse sender' where id = ${log.id}`;
    return NextResponse.json({ error: "Could not parse sender" }, { status: 422 });
  }

  // Candidate owners: users whose email integration sends from / receives at one of the recipient addresses.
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
  return NextResponse.json({ ok: true, ...r });
}
