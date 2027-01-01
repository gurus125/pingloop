import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "./db";
import { env } from "./env";
import { safeEqual } from "./crypto";
import { getQueue } from "./engine/queue";
import { VERSION } from "./version";

// Dependency-free Prometheus exposition. Enable by setting METRICS_TOKEN; scrape
// GET /metrics with "Authorization: Bearer <METRICS_TOKEN>".

const BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const httpCount = new Map<string, number>();
const httpHist = new Map<string, { buckets: number[]; sum: number; count: number }>();

function key(labels: Record<string, string>) {
  return Object.entries(labels)
    .map(([k, v]) => `${k}="${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
    .join(",");
}

export function observeHttp(method: string, route: string, status: number, seconds: number) {
  const k = key({ method, route, status: String(status) });
  httpCount.set(k, (httpCount.get(k) ?? 0) + 1);
  const hk = key({ method, route });
  const h = httpHist.get(hk) ?? { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
  BUCKETS.forEach((b, i) => {
    if (seconds <= b) h.buckets[i]++;
  });
  h.sum += seconds;
  h.count++;
  httpHist.set(hk, h);
}

export function registerMetrics(app: FastifyInstance) {
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions?.url ?? "unmatched";
    if (route === "/metrics") return;
    observeHttp(req.method, route, reply.statusCode, reply.elapsedTime / 1000);
  });
  app.get("/metrics", metricsHandler);
}

async function metricsHandler(req: FastifyRequest, reply: FastifyReply) {
  const token = process.env.METRICS_TOKEN;
  if (!token) return reply.status(404).send({ error: "Not found" });
  const given = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(given, token)) return reply.status(401).send({ error: "Unauthorized" });

  const lines: string[] = [];
  const help = (name: string, type: string, text: string) => lines.push(`# HELP ${name} ${text}`, `# TYPE ${name} ${type}`);

  help("pingloop_build_info", "gauge", "Build information");
  lines.push(`pingloop_build_info{version="${VERSION}"} 1`);

  help("pingloop_http_requests_total", "counter", "HTTP requests by route and status");
  for (const [k, v] of httpCount) lines.push(`pingloop_http_requests_total{${k}} ${v}`);
  help("pingloop_http_request_duration_seconds", "histogram", "HTTP request latency");
  for (const [k, h] of httpHist) {
    BUCKETS.forEach((b, i) => lines.push(`pingloop_http_request_duration_seconds_bucket{${k},le="${b}"} ${h.buckets[i]}`));
    lines.push(`pingloop_http_request_duration_seconds_bucket{${k},le="+Inf"} ${h.count}`);
    lines.push(`pingloop_http_request_duration_seconds_sum{${k}} ${h.sum.toFixed(6)}`);
    lines.push(`pingloop_http_request_duration_seconds_count{${k}} ${h.count}`);
  }

  const msgRows = await sql<{ channel: string; status: string; mock: boolean; n: number }[]>`
    select channel, status, is_mock as mock, count(*)::int as n from messages
     where direction = 'outbound' and created_at > now() - interval '24 hours' group by 1, 2, 3`;
  help("pingloop_messages_24h", "gauge", "Outbound messages created in the last 24h by channel/status");
  for (const r of msgRows) lines.push(`pingloop_messages_24h{${key({ channel: r.channel, status: r.status, mock: String(r.mock) })}} ${r.n}`);

  const [b] = await sql<{ due: number; overdue: number; open: number; stuck: number }[]>`
    select count(*) filter (where status = 'active' and next_run_at <= now())::int as due,
           count(*) filter (where status = 'active' and next_run_at < now() - interval '2 minutes')::int as overdue,
           count(*) filter (where status in ('active','paused'))::int as open,
           (select count(*)::int from messages where status = 'sending' and updated_at < now() - interval '5 minutes') as stuck
      from followups`;
  help("pingloop_followups_due", "gauge", "Active loops whose next run is due now");
  lines.push(`pingloop_followups_due ${b.due}`);
  help("pingloop_followups_overdue", "gauge", "Due loops not picked up for 2+ minutes (worker/cron problem if > 0 for long)");
  lines.push(`pingloop_followups_overdue ${b.overdue}`);
  help("pingloop_followups_open", "gauge", "Active or paused loops");
  lines.push(`pingloop_followups_open ${b.open}`);
  help("pingloop_messages_stuck_sending", "gauge", "Messages in 'sending' for more than 5 minutes");
  lines.push(`pingloop_messages_stuck_sending ${b.stuck}`);

  const [w] = await sql<{ n: number; age: number | null }[]>`
    select count(*) filter (where last_seen_at > now() - make_interval(secs => ${Math.max(60, env.sweepSeconds * 4)}))::int as n,
           extract(epoch from now() - max(last_seen_at))::float as age from worker_heartbeats`;
  help("pingloop_workers_alive", "gauge", "Workers with a recent heartbeat");
  lines.push(`pingloop_workers_alive ${w.n}`);
  help("pingloop_worker_heartbeat_age_seconds", "gauge", "Seconds since the most recent worker heartbeat");
  lines.push(`pingloop_worker_heartbeat_age_seconds ${w.age == null ? "NaN" : w.age.toFixed(1)}`);

  const q = getQueue();
  if (q) {
    try {
      const counts = await q.getJobCounts("waiting", "delayed", "active", "failed");
      help("pingloop_queue_jobs", "gauge", "BullMQ jobs by state");
      for (const [state, n] of Object.entries(counts)) lines.push(`pingloop_queue_jobs{state="${state}"} ${n}`);
    } catch {
      /* redis down: readiness reports it */
    }
  }
  return reply.type("text/plain; version=0.0.4").send(lines.join("\n") + "\n");
}
