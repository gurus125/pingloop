/**
 * PingLoop API server.
 *   npm run dev:api        (watch mode)
 *   npm run start:api      (production)
 * Runs migrations on boot unless MIGRATE_ON_START=false.
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });

import { buildApp } from "./app";
import { env } from "./env";
import { migrate } from "./migrate";
import { closeSql } from "./db";
import { closeQueue } from "./engine/queue";

async function main() {
  if (process.env.MIGRATE_ON_START !== "false") await migrate((m) => console.log("[migrate]", m));
  const app = await buildApp({ logger: true });
  await app.listen({ port: env.apiPort, host: process.env.API_HOST ?? "0.0.0.0" });
  console.log(`[api] PingLoop API listening on :${env.apiPort}`);
  const shutdown = async (sig: string) => {
    console.log(`[api] ${sig}, shutting down`);
    await app.close();
    await closeQueue();
    await closeSql();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((e) => {
  console.error("[api] fatal:", e);
  process.exit(1);
});
