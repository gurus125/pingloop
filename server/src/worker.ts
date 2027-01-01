/**
 * PingLoop background worker.
 *
 *   npm run worker          (loads .env.local / .env)
 *
 * Runs independently of the web app and of any browser or phone: follow-ups keep
 * going when every client is closed. Two mechanisms:
 *   1. BullMQ jobs (delayed "tick" jobs per follow-up, "deliver" jobs per message)
 *   2. A Postgres sweep every SCHEDULER_SWEEP_SECONDS that re-discovers due work,
 *      so losing Redis never loses a schedule.
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: [".env.local", ".env"], quiet: true });

import { Worker, type Job } from "bullmq";
import { QUEUE_NAME, createRedis, type JobData, closeQueue } from "./engine/queue";
import { processFollowup, deliverMessage, sweep } from "./engine/core";
import { closeSql, sql } from "./db";
import { env } from "./env";
import { purgeExpired } from "./auth/sessions";

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[worker]", ...a);

async function handle(job: Job<JobData>) {
  const d = job.data;
  if (d.type === "tick") {
    const r = await processFollowup(d.followupId);
    if (r.outcome !== "skipped") log(`tick ${d.followupId.slice(0, 8)} →`, r.outcome, "attemptNo" in r ? `#${r.attemptNo}` : r.reason);
    return r;
  }
  if (d.type === "deliver") {
    const r = await deliverMessage(d.messageId);
    if (r !== "skipped") log(`deliver ${d.messageId.slice(0, 8)} →`, r);
    return r;
  }
  return null;
}

async function main() {
  if (!env.redisUrl) {
    log("REDIS_URL is not set — running in sweep-only mode (Postgres polling, inline delivery).");
  }
  // Fail fast if the database is unreachable.
  await sql`select 1`;
  log(`connected to Postgres; sweep every ${env.sweepSeconds}s`);

  let worker: Worker<JobData> | null = null;
  if (env.redisUrl) {
    worker = new Worker<JobData>(QUEUE_NAME, handle, {
      connection: createRedis(true),
      concurrency: Number(process.env.WORKER_CONCURRENCY ?? 8),
    });
    worker.on("failed", (job, err) => log(`job ${job?.name} ${job?.id} failed:`, err.message));
    worker.on("error", (err) => log("worker error:", err.message));
    await worker.waitUntilReady();
    log(`BullMQ worker ready on queue "${QUEUE_NAME}"`);
  }

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await sweep({ inline: !env.redisUrl });
      if (r.due || r.pending || r.stuck) log("sweep", r);
    } catch (e) {
      log("sweep error:", (e as Error).message);
    } finally {
      running = false;
    }
  };
  await tick();
  const interval = setInterval(tick, env.sweepSeconds * 1000);
  // Housekeeping: drop expired sessions and old auth tokens hourly.
  const housekeeping = setInterval(() => purgeExpired().catch((e) => log("purge error:", e.message)), 3600_000);

  const shutdown = async (sig: string) => {
    log(`${sig} received, shutting down…`);
    clearInterval(interval);
    clearInterval(housekeeping);
    await worker?.close().catch(() => {});
    await closeQueue();
    await closeSql();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((e) => {
  console.error("[worker] fatal:", e);
  process.exit(1);
});
