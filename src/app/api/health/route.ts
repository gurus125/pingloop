import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { getQueue } from "@/lib/engine/queue";

export async function GET() {
  const out: Record<string, unknown> = { ok: true, time: new Date().toISOString() };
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
      const counts = await Promise.race([
        q.getJobCounts("waiting", "delayed", "active", "failed"),
        new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 2000)),
      ]);
      out.redis = "ok";
      out.queue = counts;
    } catch (e) {
      out.redis = (e as Error).message;
    }
  }
  try {
    const [w] = await sql<{ overdue: number }[]>`
      select count(*)::int as overdue from followups where status = 'active' and next_run_at < now() - interval '2 minutes'`;
    out.overdueTicks = w.overdue; // > 0 for long means no worker/cron is running
  } catch {
    /* ignore */
  }
  return NextResponse.json(out, { status: out.ok ? 200 : 503 });
}
