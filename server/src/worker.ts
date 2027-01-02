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
 * The worker records a heartbeat each sweep; the API's /readyz reports a missing worker.
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: [".env.local", ".env"], quiet: true });

import os from "node:os";
import { Worker, type Job } from "bullmq";
import { QUEUE_NAME, createRedis, type JobData, closeQueue } from "./engine/queue";
import { processFollowup, deliverMessage, sweep } from "./engine/core";
import { closeSql, sql } from "./db";
import { env } from "./env";
import { purgeExpired } from "./auth/sessions";
import { runRetention } from "./retention";
import { pollAllMailboxes } from "./channels/imap";
import { child } from "./logger";
import { assertConfig } from "./config-check";
import { VERSION } from "./version";
import { alertError } from "./alerts";

const log = child("worker");
const WORKER_ID = `${os.hostname()}:${process.pid}`;

async function handle(job: Job<JobData>) {
  const d = job.data;
  if (d.type === "tick") {
    const r = await processFollowup(d.followupId);
    if (r.outcome !== "skipped") log.info({ followupId: d.followupId, outcome: r.outcome, ...("attemptNo" in r ? { attemptNo: r.attemptNo } : { reason: r.reason }) }, "tick");
    return r;
  }
  if (d.type === "deliver") {
    const r = await deliverMessage(d.messageId);
    if (r !== "skipped") log.info({ messageId: d.messageId, result: r }, "deliver");
    return r;
  }
  return null;
}

async function heartbeat() {
  await sql`
    insert into worker_heartbeats (id, hostname, pid, version) values (${WORKER_ID}, ${os.hostname()}, ${process.pid}, ${VERSION})
    on conflict (id) do update set last_seen_at = now(), version = excluded.version`;
}

async function main() {
  assertConfig("worker", log);
  await sql`select 1`;
  log.info({ workerId: WORKER_ID, version: VERSION, sweepSeconds: env.sweepSeconds, redis: !!env.redisUrl }, "worker starting");
  if (!env.redisUrl) log.warn("REDIS_URL is not set — sweep-only mode (Postgres polling, inline delivery)");

  let worker: Worker<JobData> | null = null;
  if (env.redisUrl) {
    worker = new Worker<JobData>(QUEUE_NAME, handle, {
      connection: createRedis(true),
      concurrency: Number(process.env.WORKER_CONCURRENCY ?? 8),
      // Global throughput guard across all workers (ENG-12). Meta's default is ~80 msg/s per number.
      limiter: { max: Number(process.env.WORKER_RATE_LIMIT_PER_SEC ?? 40), duration: 1000 },
    });
    worker.on("failed", (job, err) => {
      log.warn({ job: job?.name, jobId: job?.id, err: err.message }, "job failed");
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) alertError("worker", err, { job: job.name, jobId: job.id });
    });
    worker.on("error", (err) => log.error({ err: err.message }, "worker error"));
    await worker.waitUntilReady();
    log.info({ queue: QUEUE_NAME }, "BullMQ worker ready");
  }

  let running: Promise<void> | null = null;
  let stopping = false;
  const tick = () => {
    if (running || stopping) return;
    running = (async () => {
      try {
        await heartbeat();
        const r = await sweep({ inline: !env.redisUrl });
        if (r.due || r.pending || r.stuck) log.info(r, "sweep");
      } catch (e) {
        log.error({ err: (e as Error).message }, "sweep error");
        alertError("sweep", e);
      } finally {
        running = null;
      }
    })();
  };
  tick();
  // Small jitter so several workers don't sweep in lockstep.
  const interval = setInterval(tick, env.sweepSeconds * 1000 + Math.floor(Math.random() * 500));
  // IMAP reply polling (EM-04) for mailboxes that have it enabled.
  const imapEvery = Math.max(15, Number(process.env.IMAP_POLL_SECONDS ?? 60)) * 1000;
  let imapRunning = false;
  const imapTimer = setInterval(() => {
    if (imapRunning || stopping) return;
    imapRunning = true;
    pollAllMailboxes()
      .catch((e) => log.error({ err: (e as Error).message }, "imap poll error"))
      .finally(() => (imapRunning = false));
  }, imapEvery);

  const housekeeping = setInterval(() => {
    purgeExpired().catch((e) => log.error({ err: e.message }, "purge error"));
    runRetention()
      .then((r) => (r.webhookEvents || r.messageEvents || r.idempotencyKeys || r.deletedLoops || r.orphanAttachments ? log.info(r, "retention") : undefined))
      .catch((e) => log.error({ err: e.message }, "retention error"));
  }, 3600_000);

  const shutdown = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ sig }, "shutting down: finishing in-flight work");
    clearInterval(interval);
    clearInterval(housekeeping);
    clearInterval(imapTimer);
    const force = setTimeout(() => {
      log.error("shutdown timed out after 25s; exiting");
      process.exit(1);
    }, 25_000);
    await running?.catch(() => {});
    await worker?.close().catch(() => {}); // waits for active jobs to finish
    await sql`delete from worker_heartbeats where id = ${WORKER_ID}`.catch(() => {});
    await closeQueue();
    await closeSql();
    clearTimeout(force);
    log.info("worker stopped cleanly");
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((e) => {
  log.fatal({ err: (e as Error).message }, "worker failed to start");
  process.exit(1);
});
