// The follow-up engine. Called by the BullMQ worker and by /api/cron/tick.
//
// Guarantees:
//  * Postgres is the source of truth; every step re-reads state under a row lock.
//  * An attempt is committed (attempts_made bumped, message rows inserted with a
//    unique (followup_id, attempt_no, channel) index) BEFORE anything is sent, so
//    a crash or duplicate job can never send the same attempt twice.
//  * Nothing is sent at/after the deadline, or after pause/cancel/complete.
//  * Transient provider errors are retried with backoff; permanent ones fail the
//    message. Mock-mode sends are recorded as "simulated", never "delivered".
import { randomUUID } from "node:crypto";
import { sql } from "../db";
import type { Followup, Message, Contact, Channel } from "../../../shared/types";
import {
  decideTick,
  nextRunAfterAttempt,
  bodyForAttempt,
  retryDelayMs,
  MAX_SEND_RETRIES,
  MAX_CONSECUTIVE_FAILED_ATTEMPTS,
} from "../../../shared/schedule";
import { enqueueDeliver, enqueueTick } from "./queue";
import { resolveChannel } from "../channels/integrations";
import { sendWhatsApp, insideServiceWindow, planWhatsAppMedia, uploadWhatsAppMedia, type WhatsAppCredentials, type WhatsAppMedia } from "../channels/whatsapp";
import { attachmentKind, type AttachmentRow } from "../data/attachments";
import { sendEmail, messageIdHeader } from "../channels/email";
import { SendError, type SendResult } from "../channels/types";
import { renderVariables } from "../../../shared/template";
import { fanOutEvents, deliverDueWebhooks } from "./outbound-webhooks";
import { hasWindow, isAllowed, nextAllowed, type SendWindow } from "../../../shared/send-window";
import { findSuppression, suppressionMessage, suppress, stopLoopsForAddress, unsubscribeUrl, oneClickUnsubscribeUrl } from "./suppression";

/** Rolling-24h cap on real (non-mock) outbound messages per user. 0 disables. */
export function dailySendLimit() {
  return Number(process.env.DAILY_SEND_LIMIT_PER_USER ?? 1000);
}

const LEASE_SECONDS = 120;

/** First sentence/line of the message, trimmed to a sensible subject length. */
export function defaultSubject(message: string): string {
  const first = message.split(/\n|(?<=[.!?])\s/)[0].trim();
  return first.length > 60 ? first.slice(0, 57).trimEnd() + "…" : first || "Following up";
}

export async function logEvent(messageId: string, userId: string, event: string, detail?: Record<string, unknown>) {
  await sql`insert into message_events (message_id, user_id, event, detail)
            values (${messageId}, ${userId}, ${event}, ${detail ? sql.json(detail as never) : null})`;
}

/** Atomically lease due follow-ups so concurrent sweepers never double-claim. */
export async function claimDueFollowups(limit = 50): Promise<Array<{ id: string; attempts_made: number; next_run_at: Date }>> {
  return sql`
    update followups f
       set lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
      from (
        select id from followups
         where status = 'active'
           and next_run_at <= now()
           and (lease_until is null or lease_until < now())
         order by case priority when 'urgent' then 3 when 'high' then 2 when 'normal' then 1 else 0 end desc,
                  next_run_at asc
         limit ${limit}
         for update skip locked
      ) due
     where f.id = due.id
    returning f.id, f.attempts_made, f.next_run_at`;
}

export type ProcessResult =
  | { outcome: "skipped"; reason: string; rescheduledTo?: Date }
  | { outcome: "expired"; reason: string }
  | { outcome: "sent"; attemptNo: number; messageIds: string[]; nextRunAt: Date };

/** Handle one due follow-up: expire it or commit the next attempt's messages. */
export async function processFollowup(followupId: string, now: Date = new Date()): Promise<ProcessResult> {
  const result = await sql.begin(async (tx) => {
    const [f] = await tx<Followup[]>`select * from followups where id = ${followupId} for update`;
    if (!f) return { outcome: "skipped", reason: "not found" } as ProcessResult;

    // Allow a 1s skew between Redis delay and DB clock.
    if (f.status !== "active" || !f.next_run_at || f.next_run_at.getTime() > now.getTime() + 1000) {
      await tx`update followups set lease_until = null where id = ${f.id}`;
      return { outcome: "skipped", reason: f.status !== "active" ? `status ${f.status}` : "not due" } as ProcessResult;
    }

    const decision = decideTick(
      { status: f.status, attemptsMade: f.attempts_made, maxAttempts: f.max_attempts, intervalMinutes: f.interval_minutes, deadline: f.deadline },
      now,
    );

    if (decision.type === "skip") {
      await tx`update followups set lease_until = null where id = ${f.id}`;
      return { outcome: "skipped", reason: decision.reason } as ProcessResult;
    }

    if (decision.type === "expire") {
      const reason = decision.reason === "deadline" ? "Deadline reached without a reply" : "All attempts sent without a reply";
      await tx`update followups
                  set status = 'expired', status_reason = ${decision.reason}, next_run_at = null,
                      lease_until = null, completed_at = now()
                where id = ${f.id}`;
      return { outcome: "expired", reason } as ProcessResult;
    }

    // Quiet hours / business days: defer (never past the deadline) instead of sending now.
    const [p] = await tx<{ timezone: string; quiet_hours_start: number | null; quiet_hours_end: number | null; business_days_only: boolean }[]>`
      select timezone, quiet_hours_start, quiet_hours_end, business_days_only from profiles where id = ${f.user_id}`;
    const window: SendWindow = {
      timezone: p?.timezone ?? "UTC",
      quietStart: p?.quiet_hours_start ?? null,
      quietEnd: p?.quiet_hours_end ?? null,
      businessDaysOnly: p?.business_days_only ?? false,
    };
    const bypass = (f as Followup & { bypass_window_once?: boolean }).bypass_window_once;
    if (!bypass && hasWindow(window) && !isAllowed(now, window)) {
      let at = nextAllowed(now, window);
      if (f.deadline && at.getTime() > f.deadline.getTime()) at = f.deadline;
      await tx`update followups set next_run_at = ${at}, lease_until = null where id = ${f.id}`;
      return { outcome: "skipped", reason: "outside_send_window", rescheduledTo: at } as ProcessResult;
    }

    const [contact] = await tx<Contact[]>`select * from contacts where id = ${f.contact_id}`;
    const vars = { name: contact?.name ?? "" };
    const body = renderVariables(bodyForAttempt(f.initial_message, f.followup_message, decision.attemptNo), vars);
    const baseSubject = renderVariables(f.subject || defaultSubject(f.initial_message), vars);
    const subject = decision.attemptNo === 1 ? baseSubject : `Re: ${baseSubject}`;

    // Escalation: with two channels, the first `escalate_after` attempts use only the primary.
    const esc = (f as Followup & { escalate_after?: number | null }).escalate_after;
    const attemptChannels = (f.channels as Channel[]).length > 1 && esc && decision.attemptNo <= esc ? [(f.channels as Channel[])[0]] : (f.channels as Channel[]);
    const messageIds: string[] = [];
    // The attachment rides on the first successful message of each channel (retried until one carries it).
    const attachmentId = (f as Followup & { attachment_id?: string | null }).attachment_id ?? null;
    const alreadyAttached = attachmentId
      ? new Set(
          (
            await tx<{ channel: string }[]>`
              select distinct channel from messages
               where followup_id = ${f.id} and direction = 'outbound' and attachment_id is not null and status <> 'failed'`
          ).map((r) => r.channel),
        )
      : new Set<string>();
    for (const channel of attemptChannels) {
      const to = channel === "whatsapp" ? contact?.phone : contact?.email;
      const rows = await tx<Message[]>`
        insert into messages (user_id, followup_id, contact_id, direction, channel, kind, attempt_no,
                              subject, body, to_address, status, scheduled_for, attachment_id)
        values (${f.user_id}, ${f.id}, ${f.contact_id}, 'outbound', ${channel}, ${decision.kind}, ${decision.attemptNo},
                ${channel === "email" ? subject : null}, ${body}, ${to ?? null}, 'queued', ${f.next_run_at},
                ${attachmentId && !alreadyAttached.has(channel) ? attachmentId : null})
        on conflict do nothing
        returning id`;
      if (rows[0]) messageIds.push(rows[0].id);
    }

    const nextRunAt = nextRunAfterAttempt(
      { maxAttempts: f.max_attempts, intervalMinutes: f.interval_minutes, deadline: f.deadline },
      decision.attemptNo,
      now,
    );
    await tx`update followups
                set attempts_made = ${decision.attemptNo}, last_attempt_at = ${now},
                    next_run_at = ${nextRunAt}, lease_until = null, bypass_window_once = false
              where id = ${f.id}`;
    return { outcome: "sent", attemptNo: decision.attemptNo, messageIds, nextRunAt } as ProcessResult;
  });

  if (result.outcome === "sent") {
    for (const id of result.messageIds) await enqueueDeliver(id, 0);
    await enqueueTick(followupId, result.attemptNo, result.nextRunAt);
  } else if (result.outcome === "skipped" && result.rescheduledTo) {
    const [f] = await sql<{ attempts_made: number }[]>`select attempts_made from followups where id = ${followupId}`;
    if (f) await enqueueTick(followupId, f.attempts_made, result.rescheduledTo);
  }
  return result;
}

async function mockSend(): Promise<SendResult> {
  return { providerMessageId: `mock_${randomUUID()}`, provider: "mock", status: "simulated" };
}

export type DeliverResult = "sent" | "simulated" | "failed" | "retry" | "skipped" | "deferred";

/** Deliver one queued message through its channel. Safe to call repeatedly. */
/** Upload once per phone number and reuse the media id for 25 days (WhatsApp keeps them 30). */
async function whatsappMediaId(att: AttachmentRow, creds: WhatsAppCredentials): Promise<string> {
  const fresh = att.wa_media_uploaded_at && Date.now() - att.wa_media_uploaded_at.getTime() < 25 * 86400_000;
  if (att.wa_media_id && att.wa_media_phone_id === creds.phoneNumberId && fresh) return att.wa_media_id;
  const id = await uploadWhatsAppMedia(creds, { data: att.data, mime: att.mime_type, filename: att.filename });
  await sql`update attachments set wa_media_id = ${id}, wa_media_phone_id = ${creds.phoneNumberId}, wa_media_uploaded_at = now() where id = ${att.id}`;
  return id;
}

export async function deliverMessage(messageId: string): Promise<DeliverResult> {
  // Claim: only a queued message whose retry time has come can move to "sending".
  const [msg] = await sql<Message[]>`
    update messages set status = 'sending'
     where id = ${messageId} and status = 'queued' and (next_retry_at is null or next_retry_at <= now() + interval '1 second')
    returning *`;
  if (!msg) return "skipped";

  // Re-check the parent loop: a pause/cancel/reply since the attempt was committed stops the send.
  if (msg.followup_id) {
    const [f] = await sql<Pick<Followup, "status" | "deadline">[]>`select status, deadline from followups where id = ${msg.followup_id}`;
    const stopped = !f || ["cancelled", "completed", "paused"].includes(f.status);
    const pastDeadline = f?.deadline && f.deadline.getTime() <= Date.now();
    if (stopped || pastDeadline) {
      const why = pastDeadline ? "Deadline passed before the message could be sent" : `Follow-up was ${f?.status ?? "deleted"} before sending`;
      await sql`update messages set status = 'failed', error_code = 'cancelled', error_message = ${why}, failed_at = now()
                 where id = ${msg.id}`;
      await logEvent(msg.id, msg.user_id, "cancelled", { reason: why });
      return "failed";
    }
  }

  await logEvent(msg.id, msg.user_id, "sending", { attempt: msg.retry_count + 1 });

  try {
    if (!msg.to_address) {
      throw new SendError(
        msg.channel === "whatsapp" ? "Contact has no phone number for WhatsApp" : "Contact has no email address",
        false,
        "no_address",
      );
    }
    // Compliance: never message an address that opted out, unsubscribed or bounced.
    const suppressed = await findSuppression(msg.user_id, msg.channel, msg.to_address);
    if (suppressed) throw new SendError(suppressionMessage(suppressed.reason), false, "suppressed");

    const resolved = await resolveChannel(msg.user_id, msg.channel);
    let result: SendResult;
    if (resolved.mode === "unavailable") throw new SendError(resolved.reason, false, "not_configured");

    // Abuse guard: rolling daily cap on real sends. Over the cap the message waits an hour
    // (not a failure, no retry consumed).
    const cap = dailySendLimit();
    if (resolved.mode === "live" && cap > 0) {
      const [c] = await sql<{ n: number }[]>`
        select count(*)::int as n from messages
         where user_id = ${msg.user_id} and direction = 'outbound' and not is_mock
           and status in ('sent','delivered','read') and sent_at > now() - interval '24 hours'`;
      if (c.n >= cap) {
        const at = new Date(Date.now() + 3600_000);
        await sql`update messages set status = 'queued', next_retry_at = ${at}, error_code = 'daily_limit',
                         error_message = ${`Daily limit of ${cap} messages reached; will retry automatically.`}
                   where id = ${msg.id}`;
        await logEvent(msg.id, msg.user_id, "deferred", { reason: "daily_limit", retry_at: at.toISOString() });
        await enqueueDeliver(msg.id, msg.retry_count, at);
        return "deferred";
      }
    }
    const attachment = msg.attachment_id
      ? ((await sql<AttachmentRow[]>`select * from attachments where id = ${msg.attachment_id}`)[0] ?? null)
      : null;
    let attachmentNote: string | null = null;
    if (resolved.mode === "mock") {
      result = await mockSend();
    } else if (resolved.type === "whatsapp") {
      // Outside the 24h customer-service window free-form text is rejected by Meta (131047):
      // fall back to the configured approved template automatically.
      let forceTemplate = false;
      const [c] = msg.contact_id
        ? await sql<{ name: string; last_whatsapp_inbound_at: Date | null }[]>`select name, last_whatsapp_inbound_at from contacts where id = ${msg.contact_id}`
        : [];
      if (!resolved.creds.useTemplate && resolved.creds.templateName) forceTemplate = !insideServiceWindow(c?.last_whatsapp_inbound_at);
      let media: WhatsAppMedia | undefined;
      if (attachment) {
        const kind = attachmentKind(attachment.mime_type);
        const plan = planWhatsAppMedia(resolved.creds, { template: forceTemplate || !!resolved.creds.useTemplate, kind, bodyLength: msg.body.length });
        if (plan.send) media = { kind, id: await whatsappMediaId(attachment, resolved.creds), filename: attachment.filename };
        else attachmentNote = `"${attachment.filename}" wasn't attached: ${plan.reason}`;
      }
      result = await sendWhatsApp(resolved.creds, { to: msg.to_address, body: msg.body, forceTemplate, contactFirstName: c?.name.split(/\s+/)[0], media });
    } else {
      let inReplyTo: string | null = null;
      if (msg.followup_id && (msg.attempt_no ?? 1) > 1) {
        const [prev] = await sql<{ id: string }[]>`
          select id from messages
           where followup_id = ${msg.followup_id} and channel = 'email' and direction = 'outbound'
             and attempt_no < ${msg.attempt_no} and status in ('sent','delivered','read')
           order by attempt_no desc limit 1`;
        if (prev) inReplyTo = messageIdHeader(prev.id, resolved.config.fromEmail);
      }
      const [contact] = msg.contact_id ? await sql<{ name: string }[]>`select name from contacts where id = ${msg.contact_id}` : [];
      const [profile] = await sql<{ email_signature: string | null }[]>`select email_signature from profiles where id = ${msg.user_id}`;
      result = await sendEmail(resolved.config, {
        messageId: msg.id,
        to: msg.to_address,
        toName: contact?.name,
        subject: msg.subject || "Following up",
        text: msg.body,
        inReplyTo,
        signature: profile?.email_signature ?? null,
        // RFC 8058 one-click unsubscribe for automated follow-ups (not for one-off test sends).
        unsubscribe: msg.kind === "test" ? null : { pageUrl: unsubscribeUrl(msg.user_id, msg.to_address), oneClickUrl: oneClickUnsubscribeUrl(msg.user_id, msg.to_address) },
        attachments: attachment ? [{ filename: attachment.filename, content: attachment.data, contentType: attachment.mime_type }] : undefined,
      });
    }

    await sql`update messages
                 set status = ${result.status}, provider = ${result.provider}, provider_message_id = ${result.providerMessageId},
                     is_mock = ${result.provider === "mock"}, sent_at = now(), error_code = null, error_message = null,
                     next_retry_at = null,
                     attachment_id = ${attachmentNote ? null : (msg.attachment_id ?? null)}, attachment_note = ${attachmentNote}
               where id = ${msg.id}`;
    if (attachmentNote) await logEvent(msg.id, msg.user_id, "attachment_skipped", { reason: attachmentNote });
    await logEvent(msg.id, msg.user_id, result.status, {
      provider: result.provider,
      provider_message_id: result.providerMessageId,
      ...(result.provider === "mock" ? { note: "Mock mode: nothing was sent to the recipient" } : {}),
    });
    await updateFailureStreak(msg);
    return result.status;
  } catch (e) {
    const err = e instanceof SendError ? e : new SendError((e as Error).message ?? String(e), true, "unexpected");
    const canRetry = err.transient && msg.retry_count < MAX_SEND_RETRIES;
    if (canRetry) {
      const retryAt = new Date(Date.now() + retryDelayMs(msg.retry_count));
      await sql`update messages
                   set status = 'queued', retry_count = retry_count + 1, next_retry_at = ${retryAt},
                       error_code = ${err.code}, error_message = ${err.message}
                 where id = ${msg.id}`;
      await logEvent(msg.id, msg.user_id, "retry_scheduled", { error: err.message, code: err.code, retry_at: retryAt.toISOString() });
      await enqueueDeliver(msg.id, msg.retry_count + 1, retryAt);
      return "retry";
    }
    await sql`update messages
                 set status = 'failed', error_code = ${err.code}, error_message = ${err.message}, failed_at = now(),
                     next_retry_at = null
               where id = ${msg.id}`;
    // A permanent "no such mailbox" style rejection is a hard bounce: stop emailing this address.
    if (msg.channel === "email" && msg.to_address && isHardBounce(err)) {
      await suppress(msg.user_id, "email", msg.to_address, "hard_bounce", err.message.slice(0, 300));
      await stopLoopsForAddress(msg.user_id, "email", msg.to_address, "bounced");
    }
    await logEvent(msg.id, msg.user_id, "failed", { error: err.message, code: err.code, retries: msg.retry_count });
    await updateFailureStreak(msg);
    return "failed";
  }
}

function isHardBounce(err: SendError): boolean {
  return err.code === "rejected" || /^55[0-3]$/.test(err.code) || /\b55[0-3]\b.*(user|mailbox|recipient|address)/i.test(err.message);
}

/**
 * After every channel of an attempt has a final outcome: reset the failure streak
 * if anything went out, otherwise bump it and fail the loop after N bad attempts.
 */
async function updateFailureStreak(msg: Message) {
  if (!msg.followup_id || msg.attempt_no == null) return;
  const rows = await sql<{ status: string }[]>`
    select status from messages
     where followup_id = ${msg.followup_id} and attempt_no = ${msg.attempt_no} and direction = 'outbound'`;
  if (rows.some((r) => r.status === "queued" || r.status === "sending")) return; // not final yet
  const anyOk = rows.some((r) => ["sent", "delivered", "read", "simulated"].includes(r.status));
  if (anyOk) {
    await sql`update followups set consecutive_failures = 0 where id = ${msg.followup_id} and consecutive_failures <> 0`;
    return;
  }
  const [f] = await sql<{ consecutive_failures: number; status: string }[]>`
    update followups set consecutive_failures = consecutive_failures + 1
     where id = ${msg.followup_id}
    returning consecutive_failures, status`;
  if (f && f.status === "active" && (f.consecutive_failures >= MAX_CONSECUTIVE_FAILED_ATTEMPTS || msg.attempt_no === 1)) {
    // First attempt failing on every channel almost always means bad config/number: stop early.
    await sql`update followups
                 set status = 'failed', status_reason = ${msg.attempt_no === 1 ? "first_attempt_failed" : "repeated_failures"},
                     next_run_at = null, completed_at = now()
               where id = ${msg.followup_id} and status = 'active'`;
  }
}

/**
 * Safety net run by the worker every few seconds and by /api/cron/tick:
 *  - claims due follow-ups (Redis may have lost their delayed jobs)
 *  - re-dispatches queued messages whose retry time has come
 *  - fails messages stuck in "sending" (worker crashed mid-send; outcome unknown)
 */
export async function sweep(opts: { inline: boolean; limit?: number } = { inline: false }) {
  const limit = opts.limit ?? 50;
  const due = await claimDueFollowups(limit);
  const stuck = await sql<{ id: string; user_id: string }[]>`
    update messages
       set status = 'failed', error_code = 'interrupted', failed_at = now(),
           error_message = 'Worker stopped while sending; the provider outcome is unknown. Check the recipient before resending.'
     where status = 'sending' and updated_at < now() - interval '10 minutes'
    returning id, user_id`;
  for (const s of stuck) await logEvent(s.id, s.user_id, "failed", { error: "interrupted" });

  const pending = await sql<{ id: string; retry_count: number; next_retry_at: Date | null }[]>`
    select id, retry_count, next_retry_at from messages
     where status = 'queued' and (next_retry_at is null or next_retry_at <= now())
       and updated_at < now() - interval '20 seconds'
     order by created_at
     limit ${limit}`;

  // Outgoing webhooks (transactional outbox → signed deliveries). Never blocks loop processing.
  await fanOutEvents().catch(() => 0);
  await deliverDueWebhooks().catch(() => undefined);

  if (opts.inline) {
    let processed = 0;
    for (const f of due) {
      const r = await processFollowup(f.id);
      if (r.outcome === "sent") for (const id of r.messageIds) await deliverMessage(id);
      processed++;
    }
    for (const m of pending) await deliverMessage(m.id);
    return { due: due.length, processed, pending: pending.length, stuck: stuck.length };
  }

  for (const f of due) await enqueueTick(f.id, f.attempts_made, f.next_run_at);
  for (const m of pending) await enqueueDeliver(m.id, m.retry_count, null);
  return { due: due.length, processed: 0, pending: pending.length, stuck: stuck.length };
}
