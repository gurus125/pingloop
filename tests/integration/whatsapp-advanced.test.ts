import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, deliverMessage } from "@server/engine/core";
import { saveIntegration } from "@server/channels/integrations";
import { insideServiceWindow, quickReplyIntent } from "@server/channels/whatsapp";
import { createTestUser, deleteTestUser } from "../helpers";

const requests: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
let server: http.Server;
let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let cookie = "";
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const body = data ? JSON.parse(data) : {};
      requests.push({ method: req.method!, url: req.url!, body });
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url!.includes("/message_templates")) {
        return res.end(
          JSON.stringify({
            data: [
              { name: "follow_up", language: "en_US", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "Hi! {{1}}" }] },
              { name: "draft_one", language: "en_US", status: "PENDING", category: "MARKETING", components: [{ type: "BODY", text: "x" }] },
            ],
          }),
        );
      }
      res.end(JSON.stringify(body.status === "read" ? { success: true } : { messages: [{ id: `wamid.adv.${requests.length}` }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.WHATSAPP_GRAPH_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  app = await buildApp();
  user = await createTestUser();
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: "10.55.0.1" });
  cookie = `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  server.close();
  await closeSql();
});
beforeEach(async () => {
  requests.length = 0;
  await sql`delete from followups where user_id = ${user.id}`;
  await sql`delete from contacts where user_id = ${user.id}`;
  await saveIntegration(
    user.id,
    "whatsapp",
    "live",
    { phoneNumberId: "777000", businessAccountId: "999000", templateName: "follow_up", templateLanguage: "en_US", templateHasBodyParam: true, useTemplate: false },
    { accessToken: "EAA-ADV" },
  );
});

describe("WhatsApp 24-hour window", () => {
  it("computes the customer-service window", () => {
    expect(insideServiceWindow(null)).toBe(false);
    expect(insideServiceWindow(new Date(Date.now() - 23 * 3600_000))).toBe(true);
    expect(insideServiceWindow(new Date(Date.now() - 25 * 3600_000))).toBe(false);
  });

  it("uses the template for a cold contact and free-form text inside the window", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Cold", phone: "+919833000001", channels: ["whatsapp"], initialMessage: "Checking in", intervalMinutes: 60 }));
    let r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(r.messageIds[0]);
    expect(requests.at(-1)!.body).toMatchObject({ type: "template", template: { name: "follow_up" } });

    // The contact writes back → window open → next attempt is plain text.
    await sql`update contacts set last_whatsapp_inbound_at = now() where id = ${f.contact_id}`;
    await sql`update followups set next_run_at = now() - interval '1 second' where id = ${f.id}`;
    r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(r.messageIds[0]);
    expect(requests.at(-1)!.body).toMatchObject({ type: "text", text: { body: "Checking in" } });
  });
});

describe("quick-reply buttons", () => {
  it("classifies button replies", () => {
    expect(quickReplyIntent({ type: "button", text: "Remind me later", buttonPayload: "PINGLOOP_LATER" })).toBe("later");
    expect(quickReplyIntent({ type: "interactive", text: "Done ✅", buttonPayload: "PINGLOOP_DONE" })).toBe("done");
    expect(quickReplyIntent({ type: "text", text: "later" })).toBeNull(); // typed text is a normal reply
  });

  it("'Remind me later' snoozes the loop instead of completing it", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Snooze", phone: "+919833000003", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 120 }));
    await processFollowup(f.id);
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "777000" }, messages: [{ from: "919833000003", id: `wamid.btn.${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "button", button: { text: "Remind me later", payload: "PINGLOOP_LATER" } }] } }] }],
    });
    const sig = "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex");
    await app.inject({ method: "POST", url: "/api/webhooks/whatsapp", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, payload: body });
    const [cur] = await sql<{ status: string; next_run_at: Date }[]>`select status, next_run_at from followups where id = ${f.id}`;
    expect(cur.status).toBe("active");
    expect((cur.next_run_at.getTime() - Date.now()) / 60000).toBeGreaterThan(115);
  });
});

describe("templates, read receipts, account errors", () => {
  it("lists only approved templates from the WABA", async () => {
    const res = await app.inject({ method: "GET", url: "/api/integrations/whatsapp/templates", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([{ name: "follow_up", language: "en_US", status: "APPROVED", category: "UTILITY", bodyText: "Hi! {{1}}", bodyParams: 1 }]);
    expect(requests[0].url).toContain("/999000/message_templates");
  });

  it("marks inbound replies as read and records account-level errors", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Reader", phone: "+919833000002", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await processFollowup(f.id);
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "777000" },
                messages: [{ from: "919833000002", id: `wamid.in.${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "ok" } }],
                errors: [{ code: 131042, title: "Business eligibility payment issue" }],
              },
            },
          ],
        },
      ],
    });
    const sig = "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(body).digest("hex");
    const res = await app.inject({ method: "POST", url: "/api/webhooks/whatsapp", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, payload: body });
    expect(res.statusCode).toBe(200);
    const read = requests.find((r) => r.body.status === "read");
    expect(read).toMatchObject({ url: "/v23.0/777000/messages", body: { messaging_product: "whatsapp", status: "read" } });
    const [integ] = await sql<{ status: string; last_error: string }[]>`select status, last_error from integrations where user_id = ${user.id} and type = 'whatsapp'`;
    expect(integ.status).toBe("error");
    expect(integ.last_error).toMatch(/131042/);
    const [c] = await sql<{ last_whatsapp_inbound_at: Date | null }[]>`select last_whatsapp_inbound_at from contacts where id = ${f.contact_id}`;
    expect(c.last_whatsapp_inbound_at).not.toBeNull();
  });
});
