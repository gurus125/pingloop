import { sql } from "../db";
import { getAttachmentMeta } from "./attachments";
import type { CreateFollowupInput } from "../validation";
import type { Followup, FollowupWithContact, Contact, Message } from "../../../shared/types";
import { enqueueTick } from "../engine/queue";
import { findSuppression, suppressionMessage } from "../engine/suppression";

export function maxActiveLoops() {
  return Number(process.env.MAX_ACTIVE_LOOPS_PER_USER ?? 500);
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Route param → UUID, or a 404 (malformed ids are simply "not found", never a 4xx validation error). */
export function parseId(params: unknown, key = "id"): string {
  const v = (params as Record<string, unknown> | null)?.[key];
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new HttpError(404, "Not found");
  return v.toLowerCase();
}

/** Find or create the contact, then create the follow-up and schedule its first tick. */
export async function createFollowup(userId: string, input: CreateFollowupInput): Promise<Followup> {
  const startAt = input.startAt && input.startAt.getTime() > Date.now() ? input.startAt : new Date();

  const followup = await sql.begin(async (tx) => {
    let contact: Contact | undefined;
    if (input.contactId) {
      [contact] = await tx<Contact[]>`select * from contacts where id = ${input.contactId} and user_id = ${userId}`;
      if (!contact) throw new HttpError(404, "Contact not found");
    }
    if (!contact && input.phone) {
      [contact] = await tx<Contact[]>`select * from contacts where user_id = ${userId} and phone = ${input.phone}`;
    }
    if (!contact && input.email) {
      [contact] = await tx<Contact[]>`select * from contacts where user_id = ${userId} and lower(email) = ${input.email}`;
    }
    if (contact) {
      // Fill in any missing address / refresh the name; never silently overwrite an existing address.
      const phone = contact.phone ?? input.phone;
      const email = contact.email ?? input.email;
      if (input.phone && contact.phone && contact.phone !== input.phone) {
        throw new HttpError(409, `${contact.name} already has the number ${contact.phone}. Edit the contact to change it.`);
      }
      if (input.email && contact.email && contact.email.toLowerCase() !== input.email) {
        throw new HttpError(409, `${contact.name} already has the email ${contact.email}. Edit the contact to change it.`);
      }
      [contact] = await tx<Contact[]>`
        update contacts set phone = ${phone}, email = ${email}, name = ${input.contactName || contact.name}
         where id = ${contact.id} returning *`;
    } else {
      [contact] = await tx<Contact[]>`
        insert into contacts (user_id, name, phone, email)
        values (${userId}, ${input.contactName}, ${input.phone}, ${input.email}) returning *`;
    }

    // Compliance: refuse channels whose address opted out, unsubscribed or bounced.
    for (const ch of input.channels) {
      const s = await findSuppression(userId, ch, ch === "whatsapp" ? contact.phone : contact.email);
      if (s) throw new HttpError(422, `Can't message ${contact.name} on ${ch === "whatsapp" ? "WhatsApp" : "email"}: ${suppressionMessage(s.reason)}`, { field: ch === "whatsapp" ? "phone" : "email", suppressed: true });
    }

    // Abuse guard: cap concurrently open loops per account.
    const cap = maxActiveLoops();
    if (cap > 0) {
      const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from followups where user_id = ${userId} and status in ('active','paused')`;
      if (n >= cap) throw new HttpError(429, `You have ${n} open loops, the maximum for this account. Complete or cancel some first.`);
    }

    // Duplicate prevention: the same message to the same contact within 2 minutes is almost certainly a double tap.
    const [dup] = await tx<Followup[]>`
      select * from followups
       where user_id = ${userId} and contact_id = ${contact.id} and initial_message = ${input.initialMessage}
         and status in ('active','paused') and created_at > now() - interval '2 minutes'
       limit 1`;
    if (dup) throw new HttpError(409, "An identical follow-up was just created for this contact.", { followupId: dup.id });

    if (input.attachmentId) {
      const [att] = await tx`select 1 from attachments where id = ${input.attachmentId} and user_id = ${userId}`;
      if (!att) throw new HttpError(422, "The attachment couldn't be found. Attach the file again.", { field: "attachment" });
    }

    const [f] = await tx<Followup[]>`
      insert into followups (user_id, contact_id, channels, subject, initial_message, followup_message,
                             interval_minutes, deadline, priority, max_attempts, stop_on_reply, status,
                             start_at, next_run_at, escalate_after, attachment_id)
      values (${userId}, ${contact.id}, ${input.channels}, ${input.subject || null}, ${input.initialMessage},
              ${input.followupMessage || null}, ${input.intervalMinutes}, ${input.deadline ?? null}, ${input.priority},
              ${input.maxAttempts}, ${input.stopOnReply}, 'active', ${startAt}, ${startAt}, ${input.channels.length > 1 ? (input.escalateAfter ?? null) : null},
              ${input.attachmentId ?? null})
      returning *`;
    return f;
  });

  await enqueueTick(followup.id, 0, followup.next_run_at);
  return followup;
}

export async function applyFollowupAction(
  userId: string,
  id: string,
  action: "pause" | "resume" | "cancel" | "complete" | "send_now",
): Promise<Followup> {
  const f = await sql.begin(async (tx) => {
    const [cur] = await tx<Followup[]>`select * from followups where id = ${id} and user_id = ${userId} and deleted_at is null for update`;
    if (!cur) throw new HttpError(404, "Follow-up not found");
    const open = cur.status === "active" || cur.status === "paused";
    switch (action) {
      case "pause": {
        if (cur.status !== "active") throw new HttpError(409, `Cannot pause a ${cur.status} follow-up`);
        const [r] = await tx<Followup[]>`update followups set status = 'paused', lease_until = null where id = ${id} returning *`;
        return r;
      }
      case "resume": {
        if (cur.status !== "paused") throw new HttpError(409, `Cannot resume a ${cur.status} follow-up`);
        // If the scheduled time passed while paused, send at once (deadline rules still apply at tick time).
        const [r] = await tx<Followup[]>`
          update followups set status = 'active',
                 next_run_at = greatest(coalesce(next_run_at, now()), now()), lease_until = null
           where id = ${id} returning *`;
        return r;
      }
      case "cancel": {
        if (!open) throw new HttpError(409, `Follow-up is already ${cur.status}`);
        const [r] = await tx<Followup[]>`
          update followups set status = 'cancelled', status_reason = 'manual', next_run_at = null,
                 lease_until = null, completed_at = now()
           where id = ${id} returning *`;
        return r;
      }
      case "complete": {
        if (!open && cur.status !== "expired" && cur.status !== "failed")
          throw new HttpError(409, `Follow-up is already ${cur.status}`);
        const [r] = await tx<Followup[]>`
          update followups set status = 'completed', status_reason = 'manual', next_run_at = null,
                 lease_until = null, completed_at = now()
           where id = ${id} returning *`;
        return r;
      }
      case "send_now": {
        if (cur.status !== "active") throw new HttpError(409, "Only active follow-ups can be sent now");
        if (cur.attempts_made >= cur.max_attempts) throw new HttpError(409, "All attempts have already been sent");
        if (cur.deadline && cur.deadline.getTime() <= Date.now()) throw new HttpError(409, "The deadline has passed");
        // Explicit "send now" overrides quiet hours / business days for this one attempt.
        const [r] = await tx<Followup[]>`update followups set next_run_at = now(), lease_until = null, bypass_window_once = true where id = ${id} returning *`;
        return r;
      }
    }
  });
  if (f.status === "active") await enqueueTick(f.id, f.attempts_made, f.next_run_at);
  return f;
}

export async function updateFollowup(
  userId: string,
  id: string,
  patch: {
    subject?: string | null;
    followupMessage?: string | null;
    intervalMinutes?: number;
    deadline?: Date | null;
    priority?: string;
    maxAttempts?: number;
    stopOnReply?: boolean;
  },
): Promise<Followup> {
  const f = await sql.begin(async (tx) => {
    const [cur] = await tx<Followup[]>`select * from followups where id = ${id} and user_id = ${userId} and deleted_at is null for update`;
    if (!cur) throw new HttpError(404, "Follow-up not found");
    if (!["active", "paused"].includes(cur.status)) throw new HttpError(409, `Cannot edit a ${cur.status} follow-up`);
    const interval = patch.intervalMinutes ?? cur.interval_minutes;
    const deadline = patch.deadline === undefined ? cur.deadline : patch.deadline;
    const maxAttempts = patch.maxAttempts ?? cur.max_attempts;
    if (maxAttempts < cur.attempts_made) throw new HttpError(422, `Already sent ${cur.attempts_made} messages`);
    if (deadline && deadline.getTime() <= cur.start_at.getTime()) throw new HttpError(422, "Deadline must be after the start time");
    // Recompute the next wake-up if the cadence changed and at least one attempt has gone out.
    let next = cur.next_run_at;
    if (cur.last_attempt_at && patch.intervalMinutes && patch.intervalMinutes !== cur.interval_minutes) {
      next = new Date(cur.last_attempt_at.getTime() + interval * 60_000);
      if (next.getTime() < Date.now()) next = new Date();
    }
    if (next && deadline && next.getTime() > deadline.getTime()) next = deadline;
    const [r] = await tx<Followup[]>`
      update followups set
        subject = ${patch.subject === undefined ? cur.subject : patch.subject || null},
        followup_message = ${patch.followupMessage === undefined ? cur.followup_message : patch.followupMessage || null},
        interval_minutes = ${interval}, deadline = ${deadline}, max_attempts = ${maxAttempts},
        priority = ${patch.priority ?? cur.priority},
        stop_on_reply = ${patch.stopOnReply ?? cur.stop_on_reply},
        next_run_at = ${next}, lease_until = null
      where id = ${id} returning *`;
    return r;
  });
  if (f.status === "active") await enqueueTick(f.id, f.attempts_made, f.next_run_at);
  return f;
}

export const RESTORE_WINDOW_DAYS = 30;

/**
 * Soft delete (DB-06): stop sending at once, hide everywhere, keep 30 days for undo.
 * The previous state is saved so a restore puts the loop back exactly as it was.
 */
export async function deleteFollowup(userId: string, id: string) {
  const r = await sql`
    update followups set
      pre_delete = jsonb_build_object('status', status, 'status_reason', status_reason, 'next_run_at', next_run_at, 'completed_at', completed_at),
      deleted_at = now(),
      status = case when status in ('active', 'paused') then 'cancelled' else status end,
      status_reason = case when status in ('active', 'paused') then 'deleted' else status_reason end,
      next_run_at = null, lease_until = null
    where id = ${id} and user_id = ${userId} and deleted_at is null
    returning id`;
  if (!r.length) throw new HttpError(404, "Follow-up not found");
}

/** Undo a delete within the restore window. An overdue active loop becomes due immediately. */
export async function restoreFollowup(userId: string, id: string): Promise<Followup> {
  const [f] = await sql<Followup[]>`
    update followups set
      status = coalesce(pre_delete ->> 'status', status),
      status_reason = pre_delete ->> 'status_reason',
      completed_at = (pre_delete ->> 'completed_at')::timestamptz,
      next_run_at = case when (pre_delete ->> 'status') in ('active', 'paused')
                         then greatest(coalesce((pre_delete ->> 'next_run_at')::timestamptz, now()), now()) end,
      deleted_at = null, pre_delete = null, lease_until = null
    where id = ${id} and user_id = ${userId} and deleted_at is not null
      and deleted_at > now() - make_interval(days => ${RESTORE_WINDOW_DAYS})
    returning *`;
  if (!f) throw new HttpError(404, "Nothing to restore");
  if (f.status === "active") await enqueueTick(f.id, f.attempts_made, f.next_run_at);
  return f;
}

export type FollowupListFilter = "active" | "scheduled" | "paused" | "completed" | "attention" | "all" | "deleted";

export async function listFollowups(
  userId: string,
  filter: FollowupListFilter = "active",
  opts: { q?: string; contactId?: string; limit?: number } = {},
): Promise<FollowupWithContact[]> {
  const where = {
    active: sql`f.status = 'active' and f.attempts_made > 0`,
    scheduled: sql`f.status = 'active' and f.attempts_made = 0`,
    paused: sql`f.status = 'paused'`,
    completed: sql`f.status in ('completed','cancelled')`,
    attention: sql`f.status in ('expired','failed')`,
    all: sql`true`,
    deleted: sql`true`,
  }[filter];
  const deletedCond =
    filter === "deleted"
      ? sql`f.deleted_at is not null and f.deleted_at > now() - make_interval(days => ${RESTORE_WINDOW_DAYS})`
      : sql`f.deleted_at is null`;
  const q = opts.q?.trim();
  return sql<FollowupWithContact[]>`
    select f.*, c.name as contact_name, c.phone as contact_phone, c.email as contact_email
      from followups f join contacts c on c.id = f.contact_id
     where f.user_id = ${userId} and ${where} and ${deletedCond}
       ${opts.contactId ? sql`and f.contact_id = ${opts.contactId}` : sql``}
       ${q ? sql`and (c.name ilike ${"%" + q + "%"} or f.initial_message ilike ${"%" + q + "%"} or c.phone ilike ${"%" + q + "%"} or c.email ilike ${"%" + q + "%"})` : sql``}
     order by
       case when f.status in ('active','paused') then 0 else 1 end,
       case f.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
       ${filter === "deleted" ? sql`f.deleted_at desc,` : sql``}
       coalesce(f.next_run_at, f.completed_at, f.updated_at) ${filter === "completed" || filter === "attention" ? sql`desc` : sql`asc`}
     limit ${opts.limit ?? 200}`;
}

export async function getFollowup(userId: string, id: string) {
  const [f] = await sql<FollowupWithContact[]>`
    select f.*, c.name as contact_name, c.phone as contact_phone, c.email as contact_email
      from followups f join contacts c on c.id = f.contact_id
     where f.id = ${id} and f.user_id = ${userId} and f.deleted_at is null`;
  if (!f) return null;
  const messages = await sql<Message[]>`
    select * from messages where followup_id = ${id} and user_id = ${userId} order by coalesce(sent_at, created_at), created_at`;
  const ids = [...new Set([f.attachment_id, ...messages.map((m) => m.attachment_id)].filter((x): x is string => !!x))];
  const attachments = await getAttachmentMeta(userId, ids);
  return { followup: f, messages, attachments };
}

export interface DashboardStats {
  total: number;
  active: number;
  scheduled: number;
  paused: number;
  dueToday: number;
  overdue: number;
  completed: number;
  replied: number;
  failedMessages: number;
  sentToday: number;
  simulatedCount: number;
}

export async function getDashboardStats(userId: string, timezone = "UTC"): Promise<DashboardStats> {
  const tz = safeTz(timezone);
  const [r] = await sql<DashboardStats[]>`
    with bounds as (
      select (date_trunc('day', now() at time zone ${tz}) at time zone ${tz}) as day_start,
             ((date_trunc('day', now() at time zone ${tz}) + interval '1 day') at time zone ${tz}) as day_end
    )
    select
      count(*)::int as total,
      count(*) filter (where status = 'active' and attempts_made > 0)::int as active,
      count(*) filter (where status = 'active' and attempts_made = 0)::int as scheduled,
      count(*) filter (where status = 'paused')::int as paused,
      count(*) filter (where status = 'active' and (
          (next_run_at >= (select day_start from bounds) and next_run_at < (select day_end from bounds))
       or (deadline >= (select day_start from bounds) and deadline < (select day_end from bounds))))::int as "dueToday",
      count(*) filter (where (status = 'expired' and status_reason = 'deadline')
                          or (status in ('active','paused') and deadline < now()))::int as overdue,
      count(*) filter (where status = 'completed')::int as completed,
      count(*) filter (where replied_at is not null)::int as replied,
      (select count(*) from messages m where m.user_id = ${userId} and m.status = 'failed' and m.direction = 'outbound')::int as "failedMessages",
      (select count(*) from messages m where m.user_id = ${userId} and m.direction = 'outbound'
          and m.status in ('sent','delivered','read','simulated') and m.sent_at >= (select day_start from bounds))::int as "sentToday",
      (select count(*) from messages m where m.user_id = ${userId} and m.is_mock)::int as "simulatedCount"
    from followups where user_id = ${userId} and deleted_at is null`;
  return r;
}

export async function getUpcoming(userId: string, limit = 8) {
  return sql<FollowupWithContact[]>`
    select f.*, c.name as contact_name, c.phone as contact_phone, c.email as contact_email
      from followups f join contacts c on c.id = f.contact_id
     where f.user_id = ${userId} and f.status = 'active' and f.next_run_at is not null and f.deleted_at is null
     order by f.next_run_at asc limit ${limit}`;
}

export function safeTz(tz: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}
