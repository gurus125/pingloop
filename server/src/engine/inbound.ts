// Inbound replies and provider delivery receipts.
import { sql } from "../db";
import type { Channel, Message } from "../../../shared/types";
import { logEvent } from "./core";
import { isOptOutMessage, suppress, stopLoopsForAddress } from "./suppression";
import { notifyUser } from "../push";

const RANK: Record<string, number> = { queued: 0, sending: 1, simulated: 1, sent: 2, delivered: 3, read: 4 };

export interface StatusUpdate {
  provider: "whatsapp_cloud" | "resend" | "smtp";
  providerMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  at: Date;
  errorCode?: string;
  errorMessage?: string;
  raw?: Record<string, unknown>;
}

/** Apply a delivery receipt. Statuses only move forward; "failed" wins unless already read. */
export async function applyStatusUpdate(u: StatusUpdate): Promise<"updated" | "ignored" | "unknown_message"> {
  const [msg] = await sql<Message[]>`
    select * from messages where provider = ${u.provider} and provider_message_id = ${u.providerMessageId}`;
  if (!msg) return "unknown_message";

  await logEvent(msg.id, msg.user_id, `provider_${u.status}`, {
    at: u.at.toISOString(),
    ...(u.errorCode ? { code: u.errorCode, error: u.errorMessage } : {}),
    ...(u.raw ? { raw: u.raw } : {}),
  });

  if (u.status === "failed") {
    // Permanent email bounces and spam complaints: never email this address again.
    if (msg.channel === "email" && msg.to_address && u.errorCode && /bounced|complained/.test(u.errorCode)) {
      await suppress(msg.user_id, "email", msg.to_address, u.errorCode.includes("complained") ? "complaint" : "hard_bounce", u.errorMessage);
      await stopLoopsForAddress(msg.user_id, "email", msg.to_address, "bounced");
    }
    if (msg.status === "read" || msg.status === "failed") return "ignored";
    await sql`update messages set status = 'failed', failed_at = ${u.at},
                     error_code = ${u.errorCode ?? "provider_failed"}, error_message = ${u.errorMessage ?? "Provider reported delivery failure"}
               where id = ${msg.id}`;
    return "updated";
  }
  if (msg.status === "failed") return "ignored";
  if ((RANK[u.status] ?? 0) <= (RANK[msg.status] ?? 0)) return "ignored";
  if (u.status === "delivered") {
    await sql`update messages set status = 'delivered', delivered_at = ${u.at} where id = ${msg.id}`;
  } else if (u.status === "read") {
    await sql`update messages set status = 'read', read_at = ${u.at}, delivered_at = coalesce(delivered_at, ${u.at}) where id = ${msg.id}`;
  } else {
    await sql`update messages set status = 'sent', sent_at = coalesce(sent_at, ${u.at}) where id = ${msg.id}`;
  }
  return "updated";
}

export interface InboundInput {
  channel: Channel;
  /** Restrict matching to these users (resolved from the receiving integration). */
  userIds: string[];
  fromAddress: string; // +E164 or email (lowercase)
  toAddress?: string | null;
  body: string;
  subject?: string | null;
  provider: "whatsapp_cloud" | "smtp" | "resend" | "mock";
  providerMessageId?: string | null;
  /** WhatsApp context.id — the wamid the contact replied to. */
  replyToProviderMessageId?: string | null;
  /** Email: PingLoop message UUIDs found in In-Reply-To / References. */
  replyToMessageIds?: string[];
  receivedAt?: Date;
  senderName?: string | null;
  isMock?: boolean;
  /** Quick-reply intent: "later" snoozes the loop instead of completing it. */
  quickReply?: "done" | "later" | null;
}

export interface InboundResult {
  matched: boolean;
  messageId?: string;
  followupId?: string | null;
  completedFollowup?: boolean;
  duplicate?: boolean;
  optedOut?: boolean;
}

export async function recordInbound(input: InboundInput): Promise<InboundResult> {
  const at = input.receivedAt ?? new Date();
  if (input.providerMessageId) {
    const [dup] = await sql<{ id: string }[]>`
      select id from messages where provider = ${input.provider} and provider_message_id = ${input.providerMessageId}`;
    if (dup) return { matched: true, messageId: dup.id, duplicate: true };
  }

  // 1) Thread match: the reply references one of our outbound messages.
  let anchor: Pick<Message, "user_id" | "followup_id" | "contact_id"> | undefined;
  if (input.replyToProviderMessageId) {
    [anchor] = await sql`select user_id, followup_id, contact_id from messages
                          where provider_message_id = ${input.replyToProviderMessageId} and direction = 'outbound'
                          ${input.userIds.length ? sql`and user_id in ${sql(input.userIds)}` : sql``}
                          limit 1`;
  }
  if (!anchor && input.replyToMessageIds?.length) {
    [anchor] = await sql`select user_id, followup_id, contact_id from messages
                          where id in ${sql(input.replyToMessageIds)} and direction = 'outbound'
                          ${input.userIds.length ? sql`and user_id in ${sql(input.userIds)}` : sql``}
                          limit 1`;
  }

  // 2) Address match: the sender is a known contact of one of the candidate users.
  let userId = anchor?.user_id ?? null;
  let contactId = anchor?.contact_id ?? null;
  let followupId = anchor?.followup_id ?? null;
  // A reply to a deleted loop is still recorded for the contact, just not attached to that loop.
  if (followupId) {
    const [live] = await sql`select 1 from followups where id = ${followupId} and deleted_at is null`;
    if (!live) followupId = null;
  }
  if (!userId) {
    if (!input.userIds.length) return { matched: false };
    const addrCond =
      input.channel === "whatsapp" ? sql`c.phone = ${input.fromAddress}` : sql`lower(c.email) = ${input.fromAddress.toLowerCase()}`;
    // Prefer the contact with the most recently active loop.
    const [c] = await sql<{ id: string; user_id: string }[]>`
      select c.id, c.user_id from contacts c
       left join followups f on f.contact_id = c.id and f.deleted_at is null
       where ${addrCond} and c.user_id in ${sql(input.userIds)}
       order by (f.status in ('active','paused')) desc nulls last, f.last_attempt_at desc nulls last
       limit 1`;
    if (!c) return { matched: false };
    userId = c.user_id;
    contactId = c.id;
  }
  if (!followupId && contactId) {
    const [f] = await sql<{ id: string }[]>`
      select id from followups where contact_id = ${contactId} and user_id = ${userId} and deleted_at is null
       order by (status in ('active','paused')) desc, coalesce(last_attempt_at, created_at) desc limit 1`;
    followupId = f?.id ?? null;
  }

  const [msg] = await sql<{ id: string }[]>`
    insert into messages (user_id, followup_id, contact_id, direction, channel, kind, subject, body,
                          from_address, to_address, status, provider, provider_message_id, is_mock, sent_at)
    values (${userId}, ${followupId}, ${contactId}, 'inbound', ${input.channel}, 'reply', ${input.subject ?? null},
            ${input.body || "(empty message)"}, ${input.fromAddress}, ${input.toAddress ?? null}, 'received', ${input.provider},
            ${input.providerMessageId ?? null}, ${input.isMock ?? false}, ${at})
    on conflict do nothing
    returning id`;
  if (!msg) return { matched: true, duplicate: true };
  await logEvent(msg.id, userId!, "received", { from: input.fromAddress, sender_name: input.senderName ?? undefined, mock: input.isMock || undefined });

  // Push notification to the user's phone (real replies only; best effort, never blocks).
  if (!input.isMock) {
    const [c] = contactId ? await sql<{ name: string }[]>`select name from contacts where id = ${contactId}` : [];
    void notifyUser(userId!, {
      title: `${c?.name ?? input.fromAddress} replied`,
      body: input.body,
      data: { url: followupId ? `/loops/${followupId}` : "/history?direction=inbound" },
    });
  }

  // WhatsApp 24h customer-service window starts at the contact's latest message.
  if (input.channel === "whatsapp" && contactId && !input.isMock) {
    await sql`update contacts set last_whatsapp_inbound_at = greatest(coalesce(last_whatsapp_inbound_at, ${at}), ${at}) where id = ${contactId}`;
  }

  // Opt-out ("STOP"): suppress the address and stop every open loop to it on this channel.
  if (isOptOutMessage(input.body)) {
    await suppress(userId!, input.channel, input.fromAddress, "opt_out", input.body.slice(0, 100));
    await stopLoopsForAddress(userId!, input.channel, input.fromAddress, "opted_out");
    await logEvent(msg.id, userId!, "opted_out", { channel: input.channel });
    return { matched: true, messageId: msg.id, followupId, completedFollowup: false, optedOut: true };
  }

  let completed = false;
  // "Remind me later" button: keep the loop running, push the next message back one interval.
  if (followupId && input.quickReply === "later") {
    await sql`update followups
                 set next_run_at = greatest(coalesce(next_run_at, now()), now() + make_interval(mins => interval_minutes)),
                     lease_until = null
               where id = ${followupId} and status = 'active'`;
    await logEvent(msg.id, userId!, "snoozed", { by: "quick_reply" });
    return { matched: true, messageId: msg.id, followupId, completedFollowup: false };
  }
  if (followupId) {
    const rows = await sql<{ id: string }[]>`
      update followups
         set replied_at = coalesce(replied_at, ${at}),
             status = case when stop_on_reply and status in ('active','paused') then 'completed' else status end,
             status_reason = case when stop_on_reply and status in ('active','paused') then 'replied' else status_reason end,
             next_run_at = case when stop_on_reply and status in ('active','paused') then null else next_run_at end,
             completed_at = case when stop_on_reply and status in ('active','paused') then now() else completed_at end
       where id = ${followupId}
      returning id, status`;
    completed = rows.length > 0 && (rows[0] as unknown as { status: string }).status === "completed";
  }
  return { matched: true, messageId: msg.id, followupId, completedFollowup: completed };
}
