import { sql } from "../db";
import type { Contact, MessageWithContext } from "../../../shared/types";
import { HttpError } from "./followups";

export interface ContactWithStats extends Contact {
  open_loops: number;
  total_loops: number;
  last_activity: Date | null;
}

export async function listContacts(userId: string, q?: string): Promise<ContactWithStats[]> {
  const s = q?.trim();
  return sql<ContactWithStats[]>`
    select c.*,
           count(f.id) filter (where f.status in ('active','paused'))::int as open_loops,
           count(f.id)::int as total_loops,
           max(coalesce(f.last_attempt_at, f.created_at)) as last_activity
      from contacts c left join followups f on f.contact_id = c.id and f.deleted_at is null
     where c.user_id = ${userId}
       ${s ? sql`and (c.name ilike ${"%" + s + "%"} or c.phone ilike ${"%" + s + "%"} or c.email ilike ${"%" + s + "%"})` : sql``}
     group by c.id
     order by max(coalesce(f.last_attempt_at, f.created_at)) desc nulls last, c.name asc
     limit 500`;
}

export async function getContact(userId: string, id: string) {
  const [c] = await sql<Contact[]>`select * from contacts where id = ${id} and user_id = ${userId}`;
  return c ?? null;
}

function mapUniqueViolation(e: unknown): never {
  const err = e as { code?: string; constraint_name?: string };
  if (err.code === "23505") {
    throw new HttpError(409, err.constraint_name?.includes("email") ? "A contact with this email already exists" : "A contact with this phone number already exists");
  }
  throw e;
}

export async function createContact(userId: string, v: { name: string; phone: string | null; email: string | null; notes?: string | null }) {
  try {
    const [c] = await sql<Contact[]>`
      insert into contacts (user_id, name, phone, email, notes) values (${userId}, ${v.name}, ${v.phone}, ${v.email}, ${v.notes ?? null})
      returning *`;
    return c;
  } catch (e) {
    mapUniqueViolation(e);
  }
}

export async function updateContact(userId: string, id: string, v: { name: string; phone: string | null; email: string | null; notes?: string | null }) {
  try {
    const [c] = await sql<Contact[]>`
      update contacts set name = ${v.name}, phone = ${v.phone}, email = ${v.email}, notes = ${v.notes ?? null}
       where id = ${id} and user_id = ${userId} returning *`;
    if (!c) throw new HttpError(404, "Contact not found");
    // Keep queued (not yet sent) messages pointed at the new address.
    await sql`update messages set to_address = case channel when 'whatsapp' then ${v.phone} else ${v.email} end
               where contact_id = ${id} and user_id = ${userId} and direction = 'outbound' and status = 'queued'`;
    return c;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    mapUniqueViolation(e);
  }
}

export async function deleteContact(userId: string, id: string) {
  const r = await sql`delete from contacts where id = ${id} and user_id = ${userId} returning id`;
  if (!r.length) throw new HttpError(404, "Contact not found");
}

export async function listMessages(
  userId: string,
  opts: { channel?: string; status?: string; direction?: string; q?: string; limit?: number; before?: Date } = {},
): Promise<MessageWithContext[]> {
  const q = opts.q?.trim();
  return sql<MessageWithContext[]>`
    select m.*, c.name as contact_name
      from messages m left join contacts c on c.id = m.contact_id
     where m.user_id = ${userId}
       and (m.followup_id is null or exists (select 1 from followups f where f.id = m.followup_id and f.deleted_at is null))
       ${opts.channel ? sql`and m.channel = ${opts.channel}` : sql``}
       ${opts.status ? sql`and m.status = ${opts.status}` : sql``}
       ${opts.direction ? sql`and m.direction = ${opts.direction}` : sql``}
       ${opts.before ? sql`and m.created_at < ${opts.before}` : sql``}
       ${q ? sql`and (m.body ilike ${"%" + q + "%"} or c.name ilike ${"%" + q + "%"} or m.to_address ilike ${"%" + q + "%"})` : sql``}
     order by m.created_at desc
     limit ${opts.limit ?? 100}`;
}

export async function getMessageEvents(userId: string, messageIds: string[]) {
  if (!messageIds.length) return [];
  return sql<{ id: number; message_id: string; event: string; detail: Record<string, unknown> | null; created_at: Date }[]>`
    select id, message_id, event, detail, created_at from message_events
     where user_id = ${userId} and message_id in ${sql(messageIds)} order by created_at`;
}

export interface Profile {
  id: string;
  full_name: string | null;
  timezone: string;
  default_channels: string[];
  default_interval_minutes: number;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  business_days_only: boolean;
  email_signature: string | null;
}

const PROFILE_COLS = "id, full_name, timezone, default_channels, default_interval_minutes, quiet_hours_start, quiet_hours_end, business_days_only, email_signature, locale";

export async function getProfile(userId: string): Promise<Profile> {
  const [p] = await sql<Profile[]>`select ${sql.unsafe(PROFILE_COLS)} from profiles where id = ${userId}`;
  if (p) return p;
  const [created] = await sql<Profile[]>`
    insert into profiles (id) values (${userId}) on conflict (id) do update set id = excluded.id
    returning ${sql.unsafe(PROFILE_COLS)}`;
  return created;
}

export async function updateProfile(
  userId: string,
  v: {
    fullName?: string | null;
    timezone: string;
    defaultChannels?: string[];
    defaultIntervalMinutes?: number;
    quietHoursStart?: number | null;
    quietHoursEnd?: number | null;
    businessDaysOnly?: boolean;
    emailSignature?: string | null;
  },
) {
  const cur = await getProfile(userId);
  const pick = <T,>(next: T | undefined, prev: T) => (next === undefined ? prev : next);
  const [p] = await sql<Profile[]>`
    update profiles set
           full_name = ${v.fullName === undefined ? cur.full_name : v.fullName || null},
           timezone = ${v.timezone},
           default_channels = ${pick(v.defaultChannels, cur.default_channels)},
           default_interval_minutes = ${pick(v.defaultIntervalMinutes, cur.default_interval_minutes)},
           quiet_hours_start = ${pick(v.quietHoursStart, cur.quiet_hours_start)},
           quiet_hours_end = ${pick(v.quietHoursEnd, cur.quiet_hours_end)},
           business_days_only = ${pick(v.businessDaysOnly, cur.business_days_only)},
           email_signature = ${v.emailSignature === undefined ? cur.email_signature : v.emailSignature?.trim() || null}
     where id = ${userId}
    returning ${sql.unsafe(PROFILE_COLS)}`;
  return p;
}
