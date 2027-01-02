/**
 * Integration tests run against a dedicated database (default: <dev db name>_test, or
 * TEST_DATABASE_URL), created and migrated here. A running dev stack (API/worker) on the
 * dev database can't race the tests.
 */
import { config } from "dotenv";
import postgres from "postgres";

export default async function setup() {
  config({ path: [".env.test", ".env.local"], quiet: true });
  const base = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!base) throw new Error("Set DATABASE_URL or TEST_DATABASE_URL for tests");
  const url = new URL(base);
  const dbName = process.env.TEST_DATABASE_URL ? url.pathname.slice(1) : `${url.pathname.slice(1)}_test`;
  url.pathname = `/${dbName}`;
  const testUrl = url.toString();

  const adminUrl = new URL(base);
  adminUrl.pathname = "/postgres";
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  try {
    const [exists] = await admin`select 1 from pg_database where datname = ${dbName}`;
    if (!exists) await admin.unsafe(`create database "${dbName.replace(/"/g, "")}"`);
  } catch (e) {
    // No CREATEDB permission (managed DB): fall back to an existing TEST_DATABASE_URL.
    if (!process.env.TEST_DATABASE_URL) throw e;
  } finally {
    await admin.end();
  }

  process.env.DATABASE_URL = testUrl;
  process.env.PINGLOOP_TEST_DATABASE_URL = testUrl;
  const { migrate } = await import("../server/src/migrate");
  const { closeSql } = await import("../server/src/db");
  await migrate(() => {});
  await closeSql();
}
