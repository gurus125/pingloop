// BullMQ plumbing. Redis is optional at the web tier: if it is unreachable the
// Postgres sweeper (worker) or /api/cron/tick still picks everything up, because
// every schedule lives in the followups table.
import { Queue, type JobsOptions } from "bullmq";
import IORedis from "ioredis";
import { env } from "../env";

export const QUEUE_NAME = "pingloop";

export type JobData =
  | { type: "tick"; followupId: string }
  | { type: "deliver"; messageId: string }
  | { type: "sweep" };

const g = globalThis as unknown as { __plRedis?: IORedis; __plQueue?: Queue };

export function redisAvailable(): boolean {
  return !!env.redisUrl;
}

export function createRedis(forWorker = false): IORedis {
  if (!env.redisUrl) throw new Error("REDIS_URL is not set");
  return new IORedis(env.redisUrl, {
    maxRetriesPerRequest: forWorker ? null : 1, // BullMQ workers require null
    enableOfflineQueue: forWorker,
    connectTimeout: 5_000,
    lazyConnect: false,
    tls: env.redisUrl.startsWith("rediss://") ? {} : undefined,
  });
}

export function getQueue(): Queue | null {
  if (!redisAvailable()) return null;
  if (!g.__plQueue) {
    g.__plRedis = createRedis(false);
    g.__plRedis.on("error", () => {
      /* surfaced via enqueue() failures; avoid crashing the web process */
    });
    g.__plQueue = new Queue(QUEUE_NAME, {
      connection: g.__plRedis,
      defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000, attempts: 3, backoff: { type: "exponential", delay: 5_000 } },
    });
  }
  return g.__plQueue;
}

async function add(name: string, data: JobData, opts: JobsOptions): Promise<boolean> {
  const q = getQueue();
  if (!q) return false;
  try {
    await Promise.race([
      q.add(name, data, opts),
      new Promise((_, rej) => setTimeout(() => rej(new Error("redis timeout")), 3_000)),
    ]);
    return true;
  } catch (e) {
    console.warn(`[queue] enqueue ${name} failed; sweeper will recover:`, (e as Error).message);
    return false;
  }
}

/**
 * Schedule a tick for a follow-up at `runAt`. The job id includes the expected
 * attempt count and run time, so re-scheduling after edits/resume produces a new
 * job while duplicates of the same state are dropped by BullMQ. Stale jobs are
 * harmless: processFollowup re-checks state under a row lock.
 */
export async function enqueueTick(followupId: string, attemptsMade: number, runAt: Date | null): Promise<boolean> {
  if (!runAt) return false;
  const delay = Math.max(0, runAt.getTime() - Date.now());
  return add("tick", { type: "tick", followupId }, { jobId: `tick-${followupId}-${attemptsMade}-${runAt.getTime()}`, delay });
}

export async function enqueueDeliver(messageId: string, retryCount: number, runAt?: Date | null): Promise<boolean> {
  const delay = runAt ? Math.max(0, runAt.getTime() - Date.now()) : 0;
  return add("deliver", { type: "deliver", messageId }, { jobId: `deliver-${messageId}-${retryCount}`, delay });
}

export async function closeQueue() {
  await g.__plQueue?.close().catch(() => {});
  g.__plRedis?.disconnect();
  g.__plQueue = undefined;
  g.__plRedis = undefined;
}
