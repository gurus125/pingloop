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
import { logger } from "./logger";
import { assertConfig } from "./config-check";
import { VERSION } from "./version";

async function main() {
  assertConfig("api", logger);
  if (process.env.MIGRATE_ON_START !== "false") await migrate((m) => logger.info({ component: "migrate" }, m));
  const app = await buildApp({ logger: true });
  await app.listen({ port: env.apiPort, host: process.env.API_HOST ?? "0.0.0.0" });
  logger.info({ port: env.apiPort, version: VERSION }, "PingLoop API listening");
  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return;
    closing = true;
    logger.info({ sig }, "shutting down API (draining connections)");
    await app.close(); // stops accepting, waits for in-flight requests
    await closeQueue();
    await closeSql();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((e) => {
  logger.fatal({ err: (e as Error).message }, "API failed to start");
  process.exit(1);
});
