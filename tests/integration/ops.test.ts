import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { encryptJson, decryptJson, needsReencrypt } from "@server/crypto";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, deliverMessage, sweep } from "@server/engine/core";
import { runRetention } from "@server/retention";
import type { Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

let app: FastifyInstance;
let user: { id: string };
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);

beforeAll(async () => {
  app = await buildApp();
  user = await createTestUser();
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  await closeSql();
});

describe("encryption key rotation", () => {
  it("decrypts old secrets with ENCRYPTION_KEY_PREVIOUS and flags them for re-encryption", () => {
    const oldKey = process.env.ENCRYPTION_KEY!;
    const secret = encryptJson({ accessToken: "EAA-OLD" });
    expect(needsReencrypt(secret)).toBe(false);
    const newKey = randomBytes(32).toString("base64");
    process.env.ENCRYPTION_KEY = newKey;
    try {
      expect(() => decryptJson(secret)).toThrow(/ENCRYPTION_KEY_PREVIOUS/);
      process.env.ENCRYPTION_KEY_PREVIOUS = oldKey;
      expect(decryptJson(secret)).toEqual({ accessToken: "EAA-OLD" });
      expect(needsReencrypt(secret)).toBe(true);
      const rotated = encryptJson(decryptJson(secret));
      expect(needsReencrypt(rotated)).toBe(false);
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
      expect(decryptJson(rotated)).toEqual({ accessToken: "EAA-OLD" });
    } finally {
      process.env.ENCRYPTION_KEY = oldKey;
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
    }
  });
});

describe("metrics", () => {
  it("is disabled without METRICS_TOKEN and protected with it", async () => {
    delete process.env.METRICS_TOKEN;
    expect((await app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(404);
    process.env.METRICS_TOKEN = "metrics-secret-token";
    expect((await app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(401);
    await app.inject({ method: "GET", url: "/healthz" });
    const res = await app.inject({ method: "GET", url: "/metrics", headers: { authorization: "Bearer metrics-secret-token" } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(/pingloop_http_requests_total\{method="GET",route="\/healthz",status="200"\} \d+/);
    expect(res.body).toMatch(/pingloop_followups_overdue \d+/);
    expect(res.body).toMatch(/pingloop_workers_alive \d+/);
    delete process.env.METRICS_TOKEN;
  });
});

describe("failure recovery (chaos)", () => {
  it("a message stuck in 'sending' after a crash is failed as outcome-unknown, never silently resent", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Crash", phone: "+919844000001", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    // Simulate the worker dying right after claiming the message.
    await sql`update messages set status = 'sending', updated_at = now() - interval '11 minutes' where id = ${r.messageIds[0]}`;
    await sql`alter table messages disable trigger messages_touch`;
    try {
      await sql`update messages set updated_at = now() - interval '11 minutes' where id = ${r.messageIds[0]}`;
    } finally {
      await sql`alter table messages enable trigger messages_touch`;
    }
    const s = await sweep({ inline: true });
    expect(s.stuck).toBeGreaterThanOrEqual(1);
    const [m] = await sql<Message[]>`select * from messages where id = ${r.messageIds[0]}`;
    expect(m).toMatchObject({ status: "failed", error_code: "interrupted" });
    expect(await deliverMessage(m.id)).toBe("skipped"); // never re-sent automatically
  });

  it("due loops survive a total loss of queued jobs (Redis wiped): the sweep finds them in Postgres", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "NoRedis", phone: "+919844000002", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    // No job exists anywhere (REDIS_URL is empty in tests) — only the database row.
    const r = await sweep({ inline: true });
    expect(r.processed).toBeGreaterThanOrEqual(1);
    const msgs = await sql<Message[]>`select * from messages where followup_id = ${f.id}`;
    expect(msgs).toHaveLength(1);
    expect(msgs[0].status).toBe("simulated");
    // A second sweep doesn't duplicate anything.
    await sweep({ inline: true });
    expect(await sql`select 1 from messages where followup_id = ${f.id}`).toHaveLength(1);
  });

  it("retention removes old webhook logs but keeps recent ones", async () => {
    await sql`insert into webhook_events (source, payload, created_at) values ('test', '{}', now() - interval '40 days'), ('test', '{}', now())`;
    const r = await runRetention();
    expect(r.webhookEvents).toBeGreaterThanOrEqual(1);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from webhook_events where source = 'test'`;
    expect(n).toBe(1);
    await sql`delete from webhook_events where source = 'test'`;
  });
});
