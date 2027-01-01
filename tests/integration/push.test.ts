import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, createVerify } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup } from "@server/engine/core";
import { recordInbound } from "@server/engine/inbound";
import { notifyUser } from "@server/push";
import { createTestUser, deleteTestUser } from "../helpers";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const sent: Array<{ auth?: string; body: { message: { token: string; notification: { title: string; body: string }; data: Record<string, string> } } }> = [];
let jwtVerified = false;
let server: http.Server;
let app: FastifyInstance;
let user: { id: string; email: string; password: string };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url === "/token") {
        const assertion = new URLSearchParams(raw).get("assertion")!;
        const [h, p, sig] = assertion.split(".");
        jwtVerified = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, "base64url"));
        const claims = JSON.parse(Buffer.from(p, "base64url").toString());
        jwtVerified &&= claims.scope === "https://www.googleapis.com/auth/firebase.messaging";
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "ya29.fake", expires_in: 3600 }));
        return;
      }
      const body = JSON.parse(raw);
      if (body.message.token.startsWith("dead")) return void res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { status: "NOT_FOUND" } }));
      sent.push({ auth: req.headers.authorization, body });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ name: "projects/p/messages/1" }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: "pingloop-test", client_email: "svc@pingloop-test.iam.gserviceaccount.com", private_key: privateKey, token_uri: `${base}/token` });
  process.env.FCM_BASE_URL = base;
  app = await buildApp();
  user = await createTestUser();
});
afterAll(async () => {
  delete process.env.FCM_SERVICE_ACCOUNT_JSON;
  delete process.env.FCM_BASE_URL;
  await deleteTestUser(user.id);
  await app.close();
  server.close();
  await closeSql();
});

describe("push notifications (FCM HTTP v1)", () => {
  it("registers a device and notifies it when a contact replies; dead tokens are removed", async () => {
    const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: "10.22.0.1" });
    const cookie = `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
    const reg = await app.inject({ method: "POST", url: "/api/devices", headers: { cookie }, payload: { token: "fcm-device-token-0123456789abcdef" } });
    expect(reg.json()).toEqual({ ok: true, pushConfigured: true });
    await sql`insert into device_tokens (user_id, token) values (${user.id}, 'dead-token-0123456789abcdefghij')`;

    const f = await createFollowup(user.id, createFollowupSchema.parse({ contactName: "Push Contact", phone: "+919866000001", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await processFollowup(f.id);
    await recordInbound({ channel: "whatsapp", userIds: [user.id], fromAddress: "+919866000001", body: "On it!", provider: "whatsapp_cloud", providerMessageId: `wamid.push.${Date.now()}` });
    await new Promise((res) => setTimeout(res, 300));

    expect(jwtVerified).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].auth).toBe("Bearer ya29.fake");
    expect(sent[0].body.message).toMatchObject({ token: "fcm-device-token-0123456789abcdef", notification: { title: "Push Contact replied", body: "On it!" }, data: { url: `/loops/${f.id}` } });
    const [dead] = await sql`select 1 from device_tokens where token like 'dead-%'`;
    expect(dead).toBeUndefined();
  });

  it("does nothing when FCM isn't configured", async () => {
    const saved = process.env.FCM_SERVICE_ACCOUNT_JSON;
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    expect(await notifyUser(user.id, { title: "x", body: "y" })).toBe(0);
    process.env.FCM_SERVICE_ACCOUNT_JSON = saved;
  });
});
