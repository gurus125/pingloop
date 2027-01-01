import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHmac } from "node:crypto";
import { Writable } from "node:stream";
import pino from "pino";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { isPrivateAddress, vetOutboundHost } from "@server/net-guard";
import { checkConfig } from "@server/config-check";
import { REDACT_PATHS } from "@server/logger";
import { isBreachedPassword } from "@server/auth/breach";
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createTestUser, deleteTestUser } from "../helpers";

let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let cookie = "";

beforeAll(async () => {
  app = await buildApp();
  user = await createTestUser();
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: "10.77.0.1" });
  cookie = `pl_session=${res.cookies.find((c) => c.name === "pl_session")!.value}`;
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  await closeSql();
});

describe("HTTP hardening", () => {
  it("returns a request id, security headers and no-store on every response", async () => {
    const res = await app.inject({ method: "GET", url: "/api/followups", headers: { cookie } });
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("propagates a well-formed upstream request id and puts it in error bodies", async () => {
    const res = await app.inject({ method: "GET", url: "/api/followups", headers: { "x-request-id": "edge-abc123456" } });
    expect(res.statusCode).toBe(401);
    expect(res.headers["x-request-id"]).toBe("edge-abc123456");
    expect(res.json().requestId).toBe("edge-abc123456");
    const bad = await app.inject({ method: "GET", url: "/api/followups", headers: { "x-request-id": "bad id\nwith newline" } });
    expect(bad.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("answers malformed ids with 404, never 500", async () => {
    for (const url of ["/api/followups/not-a-uuid", "/api/contacts/123", "/api/followups/' or 1=1 --"]) {
      const res = await app.inject({ method: "GET", url: encodeURI(url), headers: { cookie } });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it("blocks cross-site cookie writes even without an Origin header", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/contacts",
      headers: { cookie, "sec-fetch-site": "cross-site" },
      payload: { name: "X", phone: "+14155550111" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("rejects oversized bodies with 413", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/followups",
      headers: { cookie, "content-type": "application/json" },
      payload: JSON.stringify({ initialMessage: "x".repeat(300 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
  });

  it("validates IANA time zones", async () => {
    const bad = await app.inject({ method: "PUT", url: "/api/profile", headers: { cookie }, payload: { timezone: "Mars/Olympus" } });
    expect(bad.statusCode).toBe(422);
    const ok = await app.inject({ method: "PUT", url: "/api/profile", headers: { cookie }, payload: { timezone: "Asia/Kolkata" } });
    expect(ok.statusCode).toBe(200);
  });
});

describe("credential re-authentication & breached passwords", () => {
  it("requires the account password to store new channel secrets", async () => {
    await sql`update users set email_verified_at = now() where id = ${user.id}`;
    const body = { mode: "live", phoneNumberId: "123456", accessToken: "EAA-NEW-TOKEN" };
    const denied = await app.inject({ method: "PUT", url: "/api/integrations/whatsapp", headers: { cookie }, payload: body });
    expect(denied.statusCode).toBe(401);
    expect(denied.json().details.code).toBe("password_required");
    const wrong = await app.inject({ method: "PUT", url: "/api/integrations/whatsapp", headers: { cookie }, payload: { ...body, currentPassword: "nope-nope-1" } });
    expect(wrong.statusCode).toBe(401);
    const ok = await app.inject({ method: "PUT", url: "/api/integrations/whatsapp", headers: { cookie }, payload: { ...body, currentPassword: user.password } });
    expect(ok.statusCode).toBe(200);
    // Changing non-secret settings doesn't need the password.
    const plain = await app.inject({ method: "PUT", url: "/api/integrations/whatsapp", headers: { cookie }, payload: { mode: "live", phoneNumberId: "123456", displayPhone: "+1 555" } });
    expect(plain.statusCode).toBe(200);
    await sql`delete from integrations where user_id = ${user.id}`;
  });

  it("rejects breached passwords via k-anonymity when enabled, and fails open", async () => {
    const pw = "Breached-Password-1";
    const hash = createHash("sha1").update(pw).digest("hex").toUpperCase();
    let seenPath = "";
    const server = http.createServer((req, res) => {
      seenPath = req.url ?? "";
      res.end(`${hash.slice(5)}:42\r\n0000000000000000000000000000000000A:0`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.HIBP_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect(await isBreachedPassword(pw)).toBe(false); // disabled by default
      process.env.PASSWORD_BREACH_CHECK = "true";
      expect(await isBreachedPassword(pw)).toBe(true);
      expect(seenPath).toBe(`/range/${hash.slice(0, 5)}`); // only the 5-char prefix is sent
      expect(await isBreachedPassword("Some-Other-Password-9")).toBe(false);
      const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: `breach-${Date.now()}@example.com`, password: pw }, remoteAddress: "10.77.9.1" });
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toMatch(/data breach/);
      process.env.HIBP_BASE_URL = "http://127.0.0.1:1"; // unreachable → fail open
      expect(await isBreachedPassword(pw)).toBe(false);
    } finally {
      delete process.env.PASSWORD_BREACH_CHECK;
      delete process.env.HIBP_BASE_URL;
      server.close();
    }
  });
});

describe("API documentation", () => {
  it("serves an OpenAPI 3.1 document", async () => {
    const res = await app.inject({ method: "GET", url: "/api/docs.json" });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(["/api/followups", "/api/auth/login", "/api/webhooks/whatsapp"]));
  });
});

describe("health and readiness", () => {
  it("liveness is always cheap and public", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  it("readiness fails without a fresh worker heartbeat and passes with one", async () => {
    await sql`delete from worker_heartbeats where id like 'test:%'`;
    const stale = await sql<{ n: number }[]>`select count(*)::int as n from worker_heartbeats where last_seen_at > now() - interval '60 seconds'`;
    if (stale[0].n === 0) {
      const res = await app.inject({ method: "GET", url: "/readyz" });
      expect(res.statusCode).toBe(503);
      expect(res.json().checks.worker).toMatch(/no worker heartbeat/);
    }
    await sql`insert into worker_heartbeats (id, hostname, pid) values ('test:1', 'test', 1)`;
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(200);
    expect(res.json().checks).toMatchObject({ database: "ok", migrations: "ok" });
    await sql`delete from worker_heartbeats where id = 'test:1'`;
  });
});

describe("webhook replay protection", () => {
  it("acknowledges an identical, already-processed WhatsApp delivery without reprocessing", async () => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "999" }, statuses: [{ id: `wamid.replay.${Date.now()}`, status: "delivered", timestamp: "1700000000", recipient_id: "1" }] } }] }],
    });
    const sig = "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex");
    const send = () => app.inject({ method: "POST", url: "/api/webhooks/whatsapp", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, payload: body });
    const first = await send();
    expect(first.statusCode).toBe(200);
    expect(first.json().duplicate).toBeUndefined();
    const second = await send();
    expect(second.statusCode).toBe(200);
    expect(second.json().duplicate).toBe(true);
  });
});

describe("SSRF guard", () => {
  it("classifies private and public addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "::ffff:10.0.0.1"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "142.250.72.14", "2607:f8b0:4005:80b::200e"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("refuses internal SMTP targets and odd ports in production", async () => {
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      await expect(vetOutboundHost("127.0.0.1", 587)).rejects.toThrow(/private/);
      await expect(vetOutboundHost("169.254.169.254", 25)).rejects.toThrow(/private/);
      await expect(vetOutboundHost("smtp.example.com", 6379)).rejects.toThrow(/Port/);
      await expect(vetOutboundHost("8.8.8.8", 587)).resolves.toMatchObject({ address: "8.8.8.8", pinned: true });
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
    // Development allows local SMTP catchers such as Mailpit.
    await expect(vetOutboundHost("127.0.0.1", 1025)).resolves.toMatchObject({ pinned: false });
  });
});

describe("configuration and logging", () => {
  it("treats unsafe production config as fatal", () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { NODE_ENV: "production", APP_URL: "http://insecure.example", ENCRYPTION_KEY: "", CRON_SECRET: "short" });
      const { errors } = checkConfig("api");
      expect(errors.join("\n")).toMatch(/ENCRYPTION_KEY/);
      expect(errors.join("\n")).toMatch(/APP_URL should be https/);
      expect(errors.join("\n")).toMatch(/CRON_SECRET/);
    } finally {
      process.env = saved;
    }
  });

  it("redacts secrets from structured logs", () => {
    let out = "";
    const sink = new Writable({ write: (c, _e, cb) => ((out += c.toString()), cb()) });
    const log = pino({ redact: { paths: REDACT_PATHS, censor: "[redacted]" } }, sink);
    log.info({ req: { headers: { authorization: "Bearer SECRET-TOKEN", cookie: "pl_session=SECRET" } }, body: { password: "hunter2", accessToken: "EAA-SECRET" } }, "request");
    expect(out).not.toMatch(/SECRET|hunter2/);
    expect(out).toContain("[redacted]");
  });
});
