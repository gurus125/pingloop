import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { userId } from "../app";
import { sql } from "../db";
import { getQueue } from "../engine/queue";
import { profileSchema, templateSchema } from "../validation";
import { HttpError, parseId } from "../data/followups";
import { getDashboardStats, getUpcoming, listFollowups } from "../data/followups";
import { getProfile, listMessages, updateProfile } from "../data/misc";
import { getIntegrations } from "../channels/integrations";
import { env } from "../env";
import { pendingMigrations } from "../migrate";
import { VERSION, COMMIT } from "../version";
import { registerDevice, pushConfigured } from "../push";

/** Liveness: the process is up and serving. Never touches dependencies. */
export async function livenessHandler() {
  return { ok: true, version: VERSION };
}

/**
 * Readiness: safe to receive traffic. Checks the database, pending migrations, Redis (when
 * configured) and that a worker has checked in recently (unless REQUIRE_WORKER=false, e.g.
 * when an external cron drives /api/cron/tick).
 */
export async function readinessHandler(_req: FastifyRequest, reply: FastifyReply) {
  const checks: Record<string, string> = {};
  let ok = true;
  const fail = (k: string, v: string) => {
    ok = false;
    checks[k] = v;
  };
  try {
    await sql`select 1`;
    checks.database = "ok";
    const pending = await pendingMigrations();
    if (pending.length) fail("migrations", `pending: ${pending.join(", ")}`);
    else checks.migrations = "ok";
    if (process.env.REQUIRE_WORKER !== "false") {
      const maxAge = Math.max(60, env.sweepSeconds * 4);
      const [w] = await sql<{ n: number; newest: Date | null }[]>`
        select count(*)::int as n, max(last_seen_at) as newest from worker_heartbeats
         where last_seen_at > now() - make_interval(secs => ${maxAge})`;
      if (!w.n) fail("worker", `no worker heartbeat in the last ${maxAge}s`);
      else checks.worker = `ok (${w.n} alive)`;
    }
  } catch (e) {
    fail("database", (e as Error).message);
  }
  const q = getQueue();
  if (q) {
    try {
      await Promise.race([q.getJobCounts("waiting"), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 2000))]);
      checks.redis = "ok";
    } catch (e) {
      fail("redis", (e as Error).message);
    }
  }
  return reply.status(ok ? 200 : 503).send({ ok, version: VERSION, commit: COMMIT, checks });
}

export async function healthHandler(_req: FastifyRequest, reply: FastifyReply) {
  const out: Record<string, unknown> = { ok: true, service: "pingloop-api", version: VERSION, time: new Date().toISOString() };
  try {
    await sql`select 1`;
    out.database = "ok";
  } catch (e) {
    out.ok = false;
    out.database = (e as Error).message;
  }
  const q = getQueue();
  if (!q) out.redis = "not configured (cron/sweeper mode)";
  else {
    try {
      out.queue = await Promise.race([q.getJobCounts("waiting", "delayed", "active", "failed"), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 2000))]);
      out.redis = "ok";
    } catch (e) {
      out.redis = (e as Error).message;
    }
  }
  try {
    const [w] = await sql<{ overdue: number }[]>`select count(*)::int as overdue from followups where status = 'active' and next_run_at < now() - interval '2 minutes'`;
    out.overdueTicks = w.overdue; // stays > 0 when no worker/cron is running
  } catch {
    /* ignore */
  }
  return reply.status(out.ok ? 200 : 503).send(out);
}

export default async function miscRoutes(app: FastifyInstance) {
  app.get("/messages", async (req) => {
    const p = z
      .object({
        channel: z.enum(["whatsapp", "email"]).optional(),
        status: z.string().max(20).optional(),
        direction: z.enum(["inbound", "outbound"]).optional(),
        q: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        before: z.coerce.date().optional(),
      })
      .parse(req.query);
    const limit = p.limit ?? 100;
    const items = await listMessages(userId(req), { ...p, limit });
    // Cursor pagination: pass nextCursor back as ?before= to load older messages.
    return { items, nextCursor: items.length === limit ? items[items.length - 1].created_at : null };
  });

  /** Everything the home screen needs in one round-trip. */
  app.get("/dashboard", async (req) => {
    const uid = userId(req);
    const profile = await getProfile(uid);
    const [stats, upcoming, attention, integrations] = await Promise.all([
      getDashboardStats(uid, profile.timezone),
      getUpcoming(uid, 6),
      listFollowups(uid, "attention", { limit: 5 }),
      getIntegrations(uid),
    ]);
    const recentReplies = await sql`
      select m.id, m.followup_id, m.channel, m.body, m.is_mock, coalesce(m.sent_at, m.created_at) as at, c.name as contact_name
        from messages m left join contacts c on c.id = m.contact_id
       where m.user_id = ${uid} and m.direction = 'inbound' order by m.created_at desc limit 5`;
    const [{ n: loopsEver }] = await sql<{ n: number }[]>`select count(*)::int as n from followups where user_id = ${uid} and deleted_at is null`;
    return {
      profile,
      stats,
      upcoming,
      attention,
      recentReplies,
      channelModes: channelModes(integrations),
      onboarding: { emailVerified: !!req.auth!.user.email_verified_at, hasLiveChannel: integrations.some((i) => i.mode === "live"), hasLoop: loopsEver > 0 },
    };
  });

  app.get("/stats", async (req) => {
    const uid = userId(req);
    const profile = await getProfile(uid);
    const [stats, upcoming] = await Promise.all([getDashboardStats(uid, profile.timezone), getUpcoming(uid)]);
    return { stats, upcoming };
  });

  // ---- Data export (GDPR art. 15/20) --------------------------------------------
  app.get("/account/export", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = userId(req);
    const [user] = await sql`select id, email, email_verified_at, created_at from users where id = ${uid}`;
    const data = {
      exportedAt: new Date().toISOString(),
      format: "pingloop-export-v1",
      user,
      profile: await getProfile(uid),
      contacts: await sql`select * from contacts where user_id = ${uid} order by created_at`,
      followups: await sql`select * from followups where user_id = ${uid} order by created_at`,
      messages: await sql`select * from messages where user_id = ${uid} order by created_at`,
      integrations: await sql`select type, mode, config, status, created_at, updated_at from integrations where user_id = ${uid}`, // secrets excluded
      suppressions: await sql`select channel, address, reason, created_at from suppressions where user_id = ${uid}`,
      templates: await sql`select name, body, created_at from message_templates where user_id = ${uid}`,
      attachments: await sql`select id, filename, mime_type, size_bytes, created_at from attachments where user_id = ${uid} order by created_at`, // file bytes: download each from /api/attachments/:id
      securityLog: await sql`select event, ip, user_agent, created_at from audit_log where user_id = ${uid} order by id desc limit 500`,
    };
    return reply
      .header("content-disposition", `attachment; filename="pingloop-export-${new Date().toISOString().slice(0, 10)}.json"`)
      .type("application/json")
      .send(JSON.stringify(data, null, 2));
  });

  // ---- CSV export of message history --------------------------------------------
  app.get("/messages/export.csv", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const rows = await sql<Record<string, unknown>[]>`
      select m.created_at, m.sent_at, m.direction, m.channel, m.kind, m.attempt_no, c.name as contact, m.to_address, m.from_address,
             m.subject, m.body, m.status, m.is_mock, m.provider, m.error_message, m.delivered_at, m.read_at
        from messages m left join contacts c on c.id = m.contact_id
       where m.user_id = ${userId(req)} order by m.created_at desc limit 50000`;
    const cols = ["created_at", "sent_at", "direction", "channel", "kind", "attempt_no", "contact", "to_address", "from_address", "subject", "body", "status", "is_mock", "provider", "error_message", "delivered_at", "read_at"];
    const cell = (v: unknown) => {
      if (v == null) return "";
      let s = v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
    return reply
      .header("content-disposition", `attachment; filename="pingloop-messages-${new Date().toISOString().slice(0, 10)}.csv"`)
      .type("text/csv; charset=utf-8")
      .send("\ufeff" + csv);
  });

  // ---- Saved message templates ----------------------------------------------------
  app.get("/templates", async (req) => ({
    items: await sql`select id, name, body, updated_at from message_templates where user_id = ${userId(req)} order by name`,
  }));
  app.post("/templates", async (req, reply) => {
    const v = templateSchema.parse(req.body);
    try {
      const [t] = await sql`insert into message_templates (user_id, name, body) values (${userId(req)}, ${v.name}, ${v.body}) returning id, name, body, updated_at`;
      return reply.status(201).send({ template: t });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new HttpError(409, "You already have a template with that name");
      throw e;
    }
  });
  app.delete("/templates/:id", async (req) => {
    const r = await sql`delete from message_templates where id = ${parseId(req.params)} and user_id = ${userId(req)} returning id`;
    if (!r.length) throw new HttpError(404, "Not found");
    return { ok: true };
  });

  // ---- Push notification devices ---------------------------------------------------
  app.post("/devices", async (req, reply) => {
    const b = z.object({ token: z.string().min(20).max(4096), platform: z.enum(["android", "ios", "web"]).default("android") }).parse(req.body);
    await registerDevice(userId(req), b.token, b.platform);
    return reply.status(201).send({ ok: true, pushConfigured: pushConfigured() });
  });
  app.delete("/devices", async (req) => {
    const b = z.object({ token: z.string().min(20).max(4096) }).parse(req.body);
    await sql`delete from device_tokens where token = ${b.token} and user_id = ${userId(req)}`;
    return { ok: true };
  });

  app.get("/profile", async (req) => ({ profile: await getProfile(userId(req)), email: req.auth!.user.email }));
  app.put("/profile", async (req) => ({ profile: await updateProfile(userId(req), profileSchema.parse(req.body)) }));
  app.put("/profile/locale", async (req) => {
    const { locale } = z.object({ locale: z.enum(["en", "hi"]) }).parse(req.body);
    await sql`update profiles set locale = ${locale} where id = ${userId(req)}`;
    return { ok: true, locale };
  });
}

export function channelModes(rows: { type: string; mode: string }[]) {
  return {
    whatsapp: (rows.find((r) => r.type === "whatsapp")?.mode ?? "mock") as "mock" | "live",
    email: (rows.find((r) => r.type === "email")?.mode ?? "mock") as "mock" | "live",
  };
}
