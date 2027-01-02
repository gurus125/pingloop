import { createHmac } from "node:crypto";
import { sql } from "../db";
import { env } from "../env";
import { safeEqual } from "../crypto";
import type { Channel } from "../../../shared/types";

export type SuppressionReason = "opt_out" | "unsubscribe" | "hard_bounce" | "complaint" | "manual";

/**
 * Opt-out keywords (whole message, case/punctuation-insensitive). Covers the common carrier /
 * WhatsApp conventions plus a few Hindi/Hinglish variants.
 */
const OPT_OUT = new Set([
  "stop", "stopall", "stop all", "unsubscribe", "cancel", "end", "quit", "optout", "opt out", "opt-out",
  "stop messages", "stop messaging me", "stop texting me", "please stop", "stop please", "remove me", "do not contact",
  "dont message me", "don't message me", "band karo", "bandh karo", "mat bhejo", "बंद करो", "बंद",
]);

export function isOptOutMessage(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?¡¿,;:"'🛑✋]+/gu, "").replace(/\s+/g, " ").trim();
  return t.length > 0 && t.length <= 40 && OPT_OUT.has(t);
}

export function normalizeAddress(channel: Channel, address: string): string {
  return channel === "email" ? address.trim().toLowerCase() : address.trim();
}

export async function suppress(userId: string, channel: Channel, address: string, reason: SuppressionReason, detail?: string) {
  await sql`
    insert into suppressions (user_id, channel, address, reason, detail)
    values (${userId}, ${channel}, ${normalizeAddress(channel, address)}, ${reason}, ${detail ?? null})
    on conflict (user_id, channel, address) do nothing`;
}

export async function unsuppress(userId: string, channel: Channel, address: string) {
  await sql`delete from suppressions where user_id = ${userId} and channel = ${channel} and address = ${normalizeAddress(channel, address)}`;
}

export async function findSuppression(userId: string, channel: Channel, address: string | null | undefined) {
  if (!address) return null;
  const [row] = await sql<{ reason: SuppressionReason; created_at: Date }[]>`
    select reason, created_at from suppressions where user_id = ${userId} and channel = ${channel} and address = ${normalizeAddress(channel, address)}`;
  return row ?? null;
}

export function suppressionMessage(reason: SuppressionReason): string {
  return {
    opt_out: "The contact replied STOP and opted out of messages.",
    unsubscribe: "The contact unsubscribed from these emails.",
    hard_bounce: "This email address bounced permanently.",
    complaint: "The recipient marked a previous email as spam.",
    manual: "This address is on your do-not-contact list.",
  }[reason];
}

/**
 * Stop every open loop to a contact address on a channel (opt-out / unsubscribe / bounce).
 * Loops that also use another, unsuppressed channel keep running on that channel only.
 */
export async function stopLoopsForAddress(userId: string, channel: Channel, address: string, reason: string): Promise<number> {
  const col = channel === "whatsapp" ? sql`c.phone` : sql`lower(c.email)`;
  const rows = await sql<{ id: string; channels: Channel[] }[]>`
    select f.id, f.channels from followups f join contacts c on c.id = f.contact_id
     where f.user_id = ${userId} and f.status in ('active', 'paused') and ${col} = ${normalizeAddress(channel, address)}
       and ${channel} = any(f.channels)`;
  let stopped = 0;
  for (const f of rows) {
    const remaining = f.channels.filter((c) => c !== channel);
    if (remaining.length) {
      await sql`update followups set channels = ${remaining} where id = ${f.id}`;
    } else {
      await sql`update followups set status = 'cancelled', status_reason = ${reason}, next_run_at = null, lease_until = null, completed_at = now()
                 where id = ${f.id} and status in ('active', 'paused')`;
      stopped++;
    }
  }
  return stopped;
}

// ---- Signed one-click unsubscribe links (RFC 8058) ---------------------------------

function unsubscribeKey(): string {
  return process.env.UNSUBSCRIBE_SECRET ?? env.encryptionKey ?? "dev-unsubscribe-secret";
}

export function unsubscribeToken(userId: string, email: string): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: email.toLowerCase() })).toString("base64url");
  const sig = createHmac("sha256", unsubscribeKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function parseUnsubscribeToken(token: string): { userId: string; email: string } | null {
  const [payload, sig] = (token ?? "").split(".");
  if (!payload || !sig || token.length > 600) return null;
  const expected = createHmac("sha256", unsubscribeKey()).update(payload).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const { u, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof u === "string" && typeof e === "string" ? { userId: u, email: e } : null;
  } catch {
    return null;
  }
}

export function unsubscribeUrl(userId: string, email: string): string {
  return `${env.appUrl}/unsubscribe?token=${encodeURIComponent(unsubscribeToken(userId, email))}`;
}

export function oneClickUnsubscribeUrl(userId: string, email: string): string {
  return `${env.appUrl}/api/unsubscribe?token=${encodeURIComponent(unsubscribeToken(userId, email))}`;
}
