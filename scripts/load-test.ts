/**
 * Engine load test (PERF-04):  npx tsx scripts/load-test.ts [loops=10000] [workers=4]
 * Uses the isolated *_test database. Creates N loops that are all due now (mock mode,
 * no network), runs W concurrent sweepers, and verifies every loop got exactly one
 * first message — no duplicates, none missed — and reports throughput.
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });
const base = new URL(process.env.DATABASE_URL!);
base.pathname = `${base.pathname}_test`;
process.env.DATABASE_URL = base.toString();
process.env.REDIS_URL = ""; // inline processing, Postgres is the only coordinator
process.env.LOG_LEVEL = "silent";

const N = Number(process.argv[2] ?? 10000);
const W = Number(process.argv[3] ?? 4);

async function main() {
  const { sql, closeSql } = await import("../server/src/db");
  const { migrate } = await import("../server/src/migrate");
  const { sweep } = await import("../server/src/engine/core");
  await migrate(() => {});
  const email = `load-${Date.now()}@example.com`;
  const [u] = await sql<{ id: string }[]>`insert into users (email, password_hash) values (${email}, 'x') returning id`;
  await sql`insert into profiles (id) values (${u.id})`;

  console.log(`Seeding ${N} due loops…`);
  const t0 = Date.now();
  await sql`
    with c as (
      insert into contacts (user_id, name, phone)
      select ${u.id}, 'Load ' || g, '+9190' || lpad(g::text, 8, '0') from generate_series(1, ${N}) g
      returning id
    )
    insert into followups (user_id, contact_id, channels, initial_message, interval_minutes, max_attempts, start_at, next_run_at)
    select ${u.id}, id, array['whatsapp'], 'Load test message', 60, 3, now(), now() - interval '1 second' from c`;
  console.log(`Seeded in ${((Date.now() - t0) / 1000).toFixed(1)}s. Running ${W} concurrent workers…`);

  const t1 = Date.now();
  let rounds = 0;
  const worker = async () => {
    for (;;) {
      const r = await sweep({ inline: true, limit: 100 });
      rounds++;
      if (r.due === 0 && r.pending === 0) {
        const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from followups where user_id = ${u.id} and attempts_made = 0`;
        if (n === 0) return;
        await new Promise((res) => setTimeout(res, 50)); // others hold leases; wait briefly
      }
    }
  };
  await Promise.all(Array.from({ length: W }, worker));
  const secs = (Date.now() - t1) / 1000;

  const [check] = await sql<{ loops: number; msgs: number; dup_attempts: number; unsent: number; not_simulated: number }[]>`
    select (select count(*) from followups where user_id = ${u.id})::int as loops,
           (select count(*) from messages where user_id = ${u.id})::int as msgs,
           (select count(*) from (select followup_id from messages where user_id = ${u.id} group by followup_id, attempt_no, channel having count(*) > 1) d)::int as dup_attempts,
           (select count(*) from followups where user_id = ${u.id} and attempts_made <> 1)::int as unsent,
           (select count(*) from messages where user_id = ${u.id} and status <> 'simulated')::int as not_simulated`;
  console.log(JSON.stringify({ ...check, seconds: Number(secs.toFixed(1)), loopsPerSecond: Math.round(N / secs), sweepRounds: rounds }, null, 2));
  const ok = check.loops === N && check.msgs === N && check.dup_attempts === 0 && check.unsent === 0 && check.not_simulated === 0;
  console.log(ok ? "PASS: every loop sent exactly once" : "FAIL");
  await sql`delete from users where id = ${u.id}`;
  await closeSql();
  process.exit(ok ? 0 : 1);
}
main();
