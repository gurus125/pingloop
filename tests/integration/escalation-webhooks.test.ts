import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup, applyFollowupAction } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, sweep } from "@server/engine/core";
import { recordInbound } from "@server/engine/inbound";
import type { Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let cookie = "";
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);

const received: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
let receiverStatus = 200;
let receiver: http.Server;
let receiverUrl = "";

beforeAll(async () => {
  receiver = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ headers: req.headers, body });
      res.writeHead(receiverStatus).end();
    });
  });
  await new Promise<void>((r) => receiver.listen(0, "127.0.0.1", r));
  receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hooks/pingloop`;
  app = await buildApp();
  user = await createTestUser();
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: "10.44.0.1" });
  cookie = `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  receiver.close();
  await closeSql();
});
beforeEach(async () => {
  received.length = 0;
  receiverStatus = 200;
  await sql`delete from followups where user_id = ${user.id}`;
  await sql`delete from contacts where user_id = ${user.id}`;
  await sql`delete from webhook_endpoints where user_id = ${user.id}`;
});

describe("channel escalation", () => {
  it("uses only the primary channel until the escalation point, then both", async () => {
    const f = await createFollowup(
      user.id,
      parse({ contactName: "Esc", phone: "+919855000001", email: "esc@x.test", channels: ["whatsapp", "email"], initialMessage: "Hi", intervalMinutes: 60, maxAttempts: 3, escalateAfter: 1 }),
    );
    await processFollowup(f.id);
    await sql`update followups set next_run_at = now() - interval '1 second' where id = ${f.id}`;
    await processFollowup(f.id);
    const rows = await sql<Message[]>`select attempt_no, channel from messages where followup_id = ${f.id} order by attempt_no, channel`;
    expect(rows.map((r) => `${r.attempt_no}:${r.channel}`)).toEqual(["1:whatsapp", "2:email", "2:whatsapp"]);
  });

  it("validates escalation settings", () => {
    expect(createFollowupSchema.safeParse({ contactName: "x", phone: "+919855000002", channels: ["whatsapp"], initialMessage: "m", intervalMinutes: 60, escalateAfter: 1 }).success).toBe(false);
    expect(
      createFollowupSchema.safeParse({ contactName: "x", phone: "+919855000002", email: "a@b.co", channels: ["whatsapp", "email"], initialMessage: "m", intervalMinutes: 60, maxAttempts: 2, escalateAfter: 2 }).success,
    ).toBe(false);
  });
});

describe("outgoing webhooks", () => {
  async function addEndpoint() {
    const res = await app.inject({ method: "POST", url: "/api/webhook-endpoints", headers: { cookie }, payload: { url: receiverUrl } });
    expect(res.statusCode).toBe(201);
    return res.json() as { endpoint: { id: string }; secret: string };
  }

  function verify(secret: string, h: http.IncomingHttpHeaders, body: string) {
    const [t, v1] = String(h["pingloop-signature"]).split(",").map((p) => p.split("=")[1]);
    return createHmac("sha256", secret).update(`${t}.${body}`).digest("hex") === v1;
  }

  it("delivers signed reply.received and loop.closed events from the transactional outbox", async () => {
    const { secret } = await addEndpoint();
    const f = await createFollowup(user.id, parse({ contactName: "Hook", phone: "+919855000010", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await processFollowup(f.id);
    await recordInbound({ channel: "whatsapp", userIds: [user.id], fromAddress: "+919855000010", body: "Yes, done", provider: "mock", providerMessageId: `m-${Date.now()}`, isMock: true });
    await sweep({ inline: true });
    const types = received.map((r) => JSON.parse(r.body).type).sort();
    expect(types).toEqual(["loop.closed", "reply.received"]);
    for (const r of received) expect(verify(secret, r.headers, r.body)).toBe(true);
    const closed = JSON.parse(received.find((r) => r.headers["pingloop-event"] === "loop.closed")!.body);
    expect(closed.data).toMatchObject({ followup_id: f.id, status: "completed", reason: "replied" });
    // Delivered once only.
    await sweep({ inline: true });
    expect(received).toHaveLength(2);
  });

  it("retries failed deliveries with backoff and records the error", async () => {
    const { endpoint } = await addEndpoint();
    receiverStatus = 500;
    const f = await createFollowup(user.id, parse({ contactName: "Retry", phone: "+919855000011", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await applyFollowupAction(user.id, f.id, "cancel");
    await sweep({ inline: true });
    const [d] = await sql<{ status: string; attempts: number; error: string; next_attempt_at: Date }[]>`
      select status, attempts, error, next_attempt_at from webhook_deliveries where endpoint_id = ${endpoint.id}`;
    expect(d).toMatchObject({ status: "pending", attempts: 1, error: "HTTP 500" });
    expect(d.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    receiverStatus = 200;
    await sql`update webhook_deliveries set next_attempt_at = now() where endpoint_id = ${endpoint.id}`;
    await sweep({ inline: true });
    const [d2] = await sql<{ status: string; attempts: number }[]>`select status, attempts from webhook_deliveries where endpoint_id = ${endpoint.id}`;
    expect(d2).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("test ping works, secrets are never listed, and unsafe URLs are refused in production", async () => {
    const { endpoint } = await addEndpoint();
    const ping = await app.inject({ method: "POST", url: `/api/webhook-endpoints/${endpoint.id}/test`, headers: { cookie } });
    expect(ping.json()).toMatchObject({ ok: true, status: 200 });
    expect(JSON.parse(received.at(-1)!.body).type).toBe("ping");
    const list = await app.inject({ method: "GET", url: "/api/webhook-endpoints", headers: { cookie } });
    expect(list.body).not.toContain("secret");
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const bad = await app.inject({ method: "POST", url: "/api/webhook-endpoints", headers: { cookie }, payload: { url: "https://169.254.169.254/latest/meta-data" } });
      expect(bad.statusCode).toBe(422);
      const http1 = await app.inject({ method: "POST", url: "/api/webhook-endpoints", headers: { cookie }, payload: { url: "http://example.com/hook" } });
      expect(http1.statusCode).toBe(422);
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
  });

  it("writes no outbox rows for users without endpoints", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Quiet", phone: "+919855000012", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await applyFollowupAction(user.id, f.id, "cancel");
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from event_outbox where user_id = ${user.id} and type = 'loop.closed' and data->>'followup_id' = ${f.id}`;
    expect(n).toBe(0);
  });
});
