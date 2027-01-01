import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { HttpError } from "@/lib/data/followups";
import { getIntegration, markIntegrationStatus, resolveChannel } from "@/lib/channels/integrations";
import { sendWhatsApp, verifyWhatsAppCredentials } from "@/lib/channels/whatsapp";
import { sendEmail, verifyEmailConfig } from "@/lib/channels/email";
import { normalizePhone } from "@/lib/phone";
import { sql } from "@/lib/db";
import { logEvent } from "@/lib/engine/core";
import { SendError } from "@/lib/channels/types";

type Ctx = { params: Promise<{ type: string }> };
const schema = z.object({ to: z.string().trim().max(200).optional(), message: z.string().trim().max(1000).optional() });

/** Verify stored credentials and optionally send a real test message. */
export const POST = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { type } = await params;
  if (type !== "whatsapp" && type !== "email") throw new HttpError(404, "Unknown integration");
  const { to, message } = schema.parse(await req.json().catch(() => ({})));
  const integ = await getIntegration(user.id, type);
  const resolved = await resolveChannel(user.id, type);

  if (resolved.mode === "unavailable") {
    if (integ) await markIntegrationStatus(integ.id, false, resolved.reason);
    return NextResponse.json({ ok: false, mode: "unavailable", error: resolved.reason });
  }
  if (resolved.mode === "mock") {
    return NextResponse.json({
      ok: true,
      mode: "mock",
      note: "Mock mode: messages are recorded as “simulated” and are not sent to anyone. Switch to Live and add credentials to send for real.",
    });
  }

  // 1) Credential check
  const check =
    resolved.type === "whatsapp"
      ? await verifyWhatsAppCredentials(resolved.creds)
      : await verifyEmailConfig(resolved.config);
  await markIntegrationStatus(resolved.integrationId, check.ok, check.ok ? null : check.error);
  if (!check.ok) return NextResponse.json({ ok: false, mode: "live", error: check.error });
  if (!to) return NextResponse.json({ ok: true, mode: "live", verified: true, details: check });

  // 2) Optional real test send (recorded in history as kind = test)
  const address = type === "whatsapp" ? normalizePhone(to) : to.toLowerCase();
  if (!address || (type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address))) {
    throw new HttpError(422, type === "whatsapp" ? "Use international format, e.g. +91 98765 43210" : "Enter a valid email");
  }
  const body = message || "✅ PingLoop test message — your channel is connected.";
  const [row] = await sql<{ id: string }[]>`
    insert into messages (user_id, direction, channel, kind, subject, body, to_address, status)
    values (${user.id}, 'outbound', ${type}, 'test', ${type === "email" ? "PingLoop test email" : null}, ${body}, ${address}, 'sending')
    returning id`;
  try {
    const r =
      resolved.type === "whatsapp"
        ? await sendWhatsApp(resolved.creds, { to: address, body })
        : await sendEmail(resolved.config, { messageId: row.id, to: address, subject: "PingLoop test email", text: body });
    await sql`update messages set status = 'sent', provider = ${r.provider}, provider_message_id = ${r.providerMessageId}, sent_at = now()
               where id = ${row.id}`;
    await logEvent(row.id, user.id, "sent", { provider: r.provider, provider_message_id: r.providerMessageId });
    return NextResponse.json({ ok: true, mode: "live", sent: true, providerMessageId: r.providerMessageId });
  } catch (e) {
    const err = e instanceof SendError ? e : new SendError((e as Error).message, false);
    await sql`update messages set status = 'failed', error_code = ${err.code}, error_message = ${err.message}, failed_at = now()
               where id = ${row.id}`;
    await logEvent(row.id, user.id, "failed", { error: err.message, code: err.code });
    return NextResponse.json({ ok: false, mode: "live", error: err.message });
  }
});
