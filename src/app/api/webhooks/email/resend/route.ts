import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { sql } from "@/lib/db";
import { verifySvixSignature } from "@/lib/channels/email";
import { applyStatusUpdate } from "@/lib/engine/inbound";

// Resend delivery events → message status. https://resend.com/docs/dashboard/webhooks/event-types
const MAP: Record<string, "sent" | "delivered" | "read" | "failed" | undefined> = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.opened": "read",
  "email.bounced": "failed",
  "email.complained": "failed",
  "email.failed": "failed",
};

export async function POST(req: Request) {
  const secret = env.resendWebhookSecret;
  if (!secret) return NextResponse.json({ error: "RESEND_WEBHOOK_SECRET not configured" }, { status: 503 });
  const raw = await req.text();
  const valid = verifySvixSignature(
    raw,
    { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") },
    secret,
  );
  let body: { type?: string; created_at?: string; data?: { email_id?: string; bounce?: { message?: string } } };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  await sql`insert into webhook_events (source, signature_valid, payload, processed) values ('resend', ${valid}, ${sql.json(body as never)}, ${valid})`;
  if (!valid) return NextResponse.json({ error: "invalid signature" }, { status: 401 });

  const status = MAP[body.type ?? ""];
  const id = body.data?.email_id;
  if (!status || !id) return NextResponse.json({ ok: true, ignored: body.type });
  const r = await applyStatusUpdate({
    provider: "resend",
    providerMessageId: id,
    status,
    at: body.created_at ? new Date(body.created_at) : new Date(),
    errorCode: status === "failed" ? body.type : undefined,
    errorMessage: status === "failed" ? (body.data?.bounce?.message ?? `Resend reported ${body.type}`) : undefined,
  });
  return NextResponse.json({ ok: true, result: r });
}
