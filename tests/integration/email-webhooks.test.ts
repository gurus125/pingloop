import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { processFollowup, deliverMessage } from "@server/engine/core";
import { saveIntegration } from "@server/channels/integrations";
import { createFollowupSchema } from "@server/validation";
import { buildApp } from "@server/app";
import type { FastifyInstance } from "fastify";
import type { Followup, Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

// Local Mailpit (docker-compose.dev.yml): SMTP on 1025, HTTP API on 8025.
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const MAILPIT_SMTP_PORT = Number(process.env.MAILPIT_SMTP_PORT ?? 1025);
let userId: string;
let app: FastifyInstance;

/** Adapter so the tests read like fetch: send a Request through Fastify's inject(). */
async function call(req: Request) {
  const url = new URL(req.url);
  const res = await app.inject({
    method: req.method as "GET",
    url: url.pathname + url.search,
    headers: Object.fromEntries(req.headers.entries()),
    payload: req.method === "GET" ? undefined : await req.text(),
  });
  return { status: res.statusCode, json: async () => res.json(), text: async () => res.body };
}
const waGet = (r: Request) => call(new Request(r.url.replace("http://x/api/webhooks/whatsapp", "http://x/api/webhooks/whatsapp"), r));
const waPost = (r: Request) => call(new Request("http://x/api/webhooks/whatsapp", { method: "POST", headers: withJson(r.headers), body: r.body, duplex: "half" } as RequestInit));
const inboundPost = (r: Request) => call(r);
const resendPost = (r: Request) => call(new Request("http://x/api/webhooks/email/resend", { method: "POST", headers: withJson(r.headers), body: r.body, duplex: "half" } as RequestInit));
const cronGet = (r: Request) => call(r);
function withJson(h: Headers) {
  const n = new Headers(h);
  n.set("content-type", "application/json");
  return n;
}

async function mailpitFind(subjectContains: string) {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`subject:"${subjectContains}"`)}`);
    const json = (await res.json()) as { messages: Array<{ ID: string; Subject: string; To: Array<{ Address: string }> }> };
    if (json.messages?.length) return json.messages[0];
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);
const msgs = (fid: string) => sql<Message[]>`select * from messages where followup_id = ${fid} order by created_at`;
const reload = async (id: string) => (await sql<Followup[]>`select * from followups where id = ${id}`)[0];

beforeAll(async () => {
  userId = (await createTestUser()).id;
  app = await buildApp();
});
afterAll(async () => {
  await app.close();
  await deleteTestUser(userId);
  await closeSql();
});
beforeEach(async () => {
  await sql`delete from followups where user_id = ${userId}`;
  await sql`delete from contacts where user_id = ${userId}`;
  await sql`delete from integrations where user_id = ${userId}`;
});

describe("email over real SMTP (Mailpit)", () => {
  it("sends the initial email and a threaded follow-up, then an inbound reply completes the loop", async () => {
    await saveIntegration(
      userId,
      "email",
      "live",
      { provider: "smtp", fromEmail: "me@pingloop.test", fromName: "Test Sender", smtpHost: "127.0.0.1", smtpPort: MAILPIT_SMTP_PORT, smtpSecure: false },
      {},
    );
    const tag = `Invoice ${Date.now()}`;
    const f = await createFollowup(
      userId,
      parse({ contactName: "Zara", email: "zara@client.test", channels: ["email"], subject: tag, initialMessage: "Hi Zara,\n\nCould you pay invoice 42?", followupMessage: "Just following up!", intervalMinutes: 60 }),
    );
    const r1 = await processFollowup(f.id);
    if (r1.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(r1.messageIds[0])).toBe("sent");

    const found = await mailpitFind(tag);
    expect(found).not.toBeNull();
    expect(found!.To[0].Address).toBe("zara@client.test");
    const headers = (await (await fetch(`${MAILPIT}/api/v1/message/${found!.ID}/headers`)).json()) as Record<string, string[]>;
    const [m1] = await msgs(f.id);
    expect(headers["Message-Id"]?.[0] ?? headers["Message-ID"]?.[0]).toContain(`pl-${m1.id}@pingloop.test`);
    expect(m1).toMatchObject({ status: "sent", provider: "smtp", is_mock: false });
    expect(m1.delivered_at).toBeNull(); // SMTP acceptance is not delivery

    // Second attempt is threaded (In-Reply-To the first email).
    await sql`update followups set next_run_at = now() - interval '1 second' where id = ${f.id}`;
    const r2 = await processFollowup(f.id);
    if (r2.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(r2.messageIds[0]);
    const second = await mailpitFind(`Re: ${tag}`);
    expect(second).not.toBeNull();
    const h2 = (await (await fetch(`${MAILPIT}/api/v1/message/${second!.ID}/headers`)).json()) as Record<string, string[]>;
    expect(h2["In-Reply-To"]?.[0]).toContain(`pl-${m1.id}@`);

    // Inbound reply via the webhook (Postmark-style JSON) referencing our Message-ID.
    const res = await inboundPost(
      new Request("http://x/api/webhooks/email/inbound?secret=" + process.env.EMAIL_INBOUND_SECRET, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          From: "Zara <zara@client.test>",
          To: "me@pingloop.test",
          Subject: `Re: ${tag}`,
          TextBody: "Paid this morning!\n\nOn Mon, Test Sender wrote:\n> Could you pay invoice 42?",
          MessageID: `<reply-${Date.now()}@client.test>`,
          Headers: [{ Name: "In-Reply-To", Value: `<pl-${m1.id}@pingloop.test>` }],
        }),
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toMatchObject({ matched: true, followupId: f.id, completedFollowup: true });
    const inbound = (await msgs(f.id)).find((m) => m.direction === "inbound")!;
    expect(inbound.body).toBe("Paid this morning!"); // quoted history stripped
    expect((await reload(f.id)).status).toBe("completed");
  });

  it("rejects inbound email without the shared secret", async () => {
    const res = await inboundPost(new Request("http://x/api/webhooks/email/inbound?secret=wrong", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
    expect(res.status).toBe(401);
  });

  it("fails the message honestly when the SMTP server is unreachable", async () => {
    await saveIntegration(userId, "email", "live", { provider: "smtp", fromEmail: "me@pingloop.test", smtpHost: "127.0.0.1", smtpPort: 1 }, {});
    const f = await createFollowup(userId, parse({ contactName: "Yan", email: "yan@client.test", channels: ["email"], initialMessage: "Hello", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    // Connection refused is transient → retry scheduled, never "sent".
    expect(await deliverMessage(r.messageIds[0])).toBe("retry");
    const [m] = await msgs(f.id);
    expect(m.status).toBe("queued");
    expect(m.error_message).toMatch(/SMTP/);
  });
});

describe("WhatsApp webhook route", () => {
  const appSecret = process.env.WHATSAPP_APP_SECRET!;
  const sign = (body: string) => "sha256=" + createHmac("sha256", appSecret).update(body).digest("hex");

  it("answers Meta's verification challenge only with the right token", async () => {
    const ok = await waGet(new Request(`http://x/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN}&hub.challenge=12345`));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("12345");
    const bad = await waGet(new Request(`http://x/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`));
    expect(bad.status).toBe(403);
  });

  it("rejects a payload with a bad signature", async () => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    const res = await waPost(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": "sha256=deadbeef" } }));
    expect(res.status).toBe(401);
  });

  it("applies delivery receipts and records replies from a signed payload", async () => {
    await saveIntegration(userId, "whatsapp", "live", { phoneNumberId: "555000111" }, { accessToken: "EAA" });
    const f = await createFollowup(userId, parse({ contactName: "Vik", phone: "+919812345678", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    // Pretend the engine already sent attempt 1 with a known wamid.
    await sql`insert into messages (user_id, followup_id, contact_id, direction, channel, kind, attempt_no, body, to_address, status, provider, provider_message_id, sent_at)
              values (${userId}, ${f.id}, ${f.contact_id}, 'outbound', 'whatsapp', 'initial', 1, 'Hi', '+919812345678', 'sent', 'whatsapp_cloud', 'wamid.HOOK1', now())`;
    await sql`update followups set attempts_made = 1 where id = ${f.id}`;

    const ts = String(Math.floor(Date.now() / 1000));
    const payload = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { display_phone_number: "15550001111", phone_number_id: "555000111" },
                statuses: [
                  { id: "wamid.HOOK1", status: "delivered", timestamp: ts, recipient_id: "919812345678" },
                  { id: "wamid.HOOK1", status: "read", timestamp: ts, recipient_id: "919812345678" },
                ],
                contacts: [{ wa_id: "919812345678", profile: { name: "Vik" } }],
                messages: [{ from: "919812345678", id: "wamid.IN1", timestamp: ts, type: "text", text: { body: "Will do 👍" }, context: { id: "wamid.HOOK1" } }],
              },
            },
          ],
        },
      ],
    };
    const body = JSON.stringify(payload);
    const res = await waPost(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": sign(body) } }));
    expect(res.status).toBe(200);
    const all = await msgs(f.id);
    const out = all.find((m) => m.direction === "outbound")!;
    const inn = all.find((m) => m.direction === "inbound")!;
    expect(out.status).toBe("read");
    expect(out.delivered_at).not.toBeNull();
    expect(inn).toMatchObject({ body: "Will do 👍", status: "received", provider_message_id: "wamid.IN1" });
    expect((await reload(f.id)).status).toBe("completed");

    // Meta retries the same webhook: no duplicates.
    const again = await waPost(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": sign(body) } }));
    expect(again.status).toBe(200);
    expect((await msgs(f.id)).filter((m) => m.direction === "inbound")).toHaveLength(1);
  });

  it("marks a message failed when WhatsApp reports failure", async () => {
    await saveIntegration(userId, "whatsapp", "live", { phoneNumberId: "555000111" }, { accessToken: "EAA" });
    const f = await createFollowup(userId, parse({ contactName: "Uma", phone: "+919800000009", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const wamid = `wamid.FAIL.${Date.now()}`; // unique per run: identical bodies are de-duplicated as replays
    await sql`insert into messages (user_id, followup_id, contact_id, direction, channel, kind, attempt_no, body, status, provider, provider_message_id)
              values (${userId}, ${f.id}, ${f.contact_id}, 'outbound', 'whatsapp', 'initial', 1, 'Hi', 'sent', 'whatsapp_cloud', ${wamid})`;
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "555000111" }, statuses: [{ id: wamid, status: "failed", timestamp: "1700000000", recipient_id: "919800000009", errors: [{ code: 131026, title: "Message undeliverable" }] }] } }] }],
    });
    await waPost(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": sign(body) } }));
    const [m] = await msgs(f.id);
    expect(m).toMatchObject({ status: "failed", error_code: "131026" });
  });
});

describe("Resend webhook + cron endpoint", () => {
  it("verifies Svix signatures and maps delivery events", async () => {
    const secret = "whsec_" + Buffer.from("test-secret-bytes-1234567890").toString("base64");
    process.env.RESEND_WEBHOOK_SECRET = secret;
    const f = await createFollowup(userId, parse({ contactName: "Tia", email: "tia@x.test", channels: ["email"], initialMessage: "Hi", intervalMinutes: 60 }));
    await sql`insert into messages (user_id, followup_id, contact_id, direction, channel, kind, attempt_no, body, status, provider, provider_message_id)
              values (${userId}, ${f.id}, ${f.contact_id}, 'outbound', 'email', 'initial', 1, 'Hi', 'sent', 'resend', 're_123')`;
    const body = JSON.stringify({ type: "email.delivered", created_at: new Date().toISOString(), data: { email_id: "re_123" } });
    const id = "msg_1";
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
    const bad = await resendPost(new Request("http://x", { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": "v1,AAAA" } }));
    expect(bad.status).toBe(401);
    const ok = await resendPost(new Request("http://x", { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` } }));
    expect(ok.status).toBe(200);
    const [m] = await msgs(f.id);
    expect(m.status).toBe("delivered");
    delete process.env.RESEND_WEBHOOK_SECRET;
  });

  it("cron tick requires the secret and processes due loops inline", async () => {
    const f = await createFollowup(userId, parse({ contactName: "Sam", phone: "+919811100000", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    expect((await cronGet(new Request("http://x/api/cron/tick"))).status).toBe(401);
    const res = await cronGet(new Request("http://x/api/cron/tick", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
    expect(res.status).toBe(200);
    const [m] = await msgs(f.id);
    expect(m.status).toBe("simulated");
  });
});
