/**
 * Minimal, safe migration runner: applies server/migrations/*.sql in filename order,
 * each in its own transaction, recording applied files in schema_migrations.
 * A Postgres advisory lock makes concurrent runs (e.g. several containers) safe.
 *
 *   npm run db:migrate
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { getSql } from "./db";

// Works under CommonJS (tsx) and ESM (vitest).
const HERE = typeof __dirname !== "undefined" ? __dirname : path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR ?? path.resolve(HERE, "../migrations");

/** Migration files present on disk that the database hasn't applied yet. */
export async function pendingMigrations(): Promise<string[]> {
  const sql = getSql();
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const [exists] = await sql<{ t: string | null }[]>`select to_regclass('public.schema_migrations')::text as t`;
  if (!exists?.t) return files;
  const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
  return files.filter((f) => !done.has(f));
}

export async function migrate(log: (m: string) => void = console.log): Promise<string[]> {
  const sql = getSql();
  const applied: string[] = [];
  await sql`select pg_advisory_lock(727274)`;
  try {
    await sql`create table if not exists schema_migrations (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`;
    const done = new Map((await sql<{ name: string; checksum: string }[]>`select name, checksum from schema_migrations`).map((r) => [r.name, r.checksum]));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      const body = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      const checksum = createHash("sha256").update(body).digest("hex");
      if (done.has(file)) {
        if (done.get(file) !== checksum) log(`! ${file} changed after it was applied (checksum mismatch) — write a new migration instead`);
        continue;
      }
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into schema_migrations (name, checksum) values (${file}, ${checksum})`;
      });
      applied.push(file);
      log(`✓ applied ${file}`);
    }
    if (!applied.length) log("Database is up to date.");
  } finally {
    await sql`select pg_advisory_unlock(727274)`;
  }
  return applied;
}

// CLI entry
if (/(server\/src\/migrate\.ts|dist\/migrate\.js)$/.test((process.argv[1] ?? "").replace(/\\/g, "/"))) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("dotenv").config({ path: [".env.local", ".env"], quiet: true });
  migrate()
    .then(() => getSql().end())
    .catch(async (e) => {
      console.error("Migration failed:", e.message);
      await getSql().end();
      process.exit(1);
    });
}
