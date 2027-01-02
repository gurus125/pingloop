import type { FastifyRequest } from "fastify";
import { sql } from "./db";
import { child } from "./logger";

const log = child("audit");

/** Security audit trail (SEC-10). Never throws: auditing must not break the request. */
export async function audit(userId: string | null, event: string, req?: FastifyRequest | null, detail?: Record<string, unknown>) {
  try {
    await sql`insert into audit_log (user_id, event, ip, user_agent, detail)
              values (${userId}, ${event}, ${req?.ip ?? null}, ${(req?.headers["user-agent"] ?? "").slice(0, 300) || null},
                      ${detail ? sql.json(detail as never) : null})`;
    log.info({ userId, event, ip: req?.ip, requestId: req?.id }, "audit");
  } catch (e) {
    log.error({ err: (e as Error).message, event }, "audit write failed");
  }
}
