import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { userId } from "../app";
import { sql } from "../db";
import { getQueue } from "../engine/queue";
import { profileSchema } from "../validation";
import { getDashboardStats, getUpcoming, listFollowups } from "../data/followups";
import { getProfile, listMessages, updateProfile } from "../data/misc";
import { getIntegrations } from "../channels/integrations";
import { env } from "../env";
import { pendingMigrations } from "../migrate";
import { VERSION, COMMIT } from "../version";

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
    return { items: await listMessages(userId(req), p) };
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
    return { profile, stats, upcoming, attention, channelModes: channelModes(integrations) };
  });

  app.get("/stats", async (req) => {
    const uid = userId(req);
    const profile = await getProfile(uid);
    const [stats, upcoming] = await Promise.all([getDashboardStats(uid, profile.timezone), getUpcoming(uid)]);
    return { stats, upcoming };
  });

  app.get("/profile", async (req) => ({ profile: await getProfile(userId(req)), email: req.auth!.user.email }));
  app.put("/profile", async (req) => ({ profile: await updateProfile(userId(req), profileSchema.parse(req.body)) }));
}

export function channelModes(rows: { type: string; mode: string }[]) {
  return {
    whatsapp: (rows.find((r) => r.type === "whatsapp")?.mode ?? "mock") as "mock" | "live",
    email: (rows.find((r) => r.type === "email")?.mode ?? "mock") as "mock" | "live",
  };
}
