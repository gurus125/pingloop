import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, deliverMessage } from "@server/engine/core";
import { recordInbound } from "@server/engine/inbound";
import { saveIntegration } from "@server/channels/integrations";
import { isOptOutMessage, unsubscribeToken } from "@server/engine/suppression";
import type { Followup, Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let cookie = "";
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);
const reload = async (id: string) => (await sql<Followup[]>`select * from followups where id = ${id}`)[0];
const msgs = (fid: string) => sql<Message[]>`select * from messages where followup_id = ${fid} order by created_at`;

async function login(u: { email: string; password: string }, ip: string) {
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: u.password }, remoteAddress: ip });
  return `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
}

beforeAll(async () => {
  app = await buildApp();
  user = await createTestUser();
  cookie = await login(user, "10.88.0.1");
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  await closeSql();
});
beforeEach(async () => {
  await sql`delete from followups where user_id = ${user.id}`;
  await sql`delete from contacts where user_id = ${user.id}`;
  await sql`delete from integrations where user_id = ${user.id}`;
  await sql`delete from suppressions where user_id = ${user.id}`;
  delete process.env.DAILY_SEND_LIMIT_PER_USER;
  delete process.env.MAX_ACTIVE_LOOPS_PER_USER;
});

describe("opt-out (STOP)", () => {
  it("recognises common opt-out replies but not normal sentences", () => {
    for (const t of ["STOP", "stop.", "Stop please", "UNSUBSCRIBE", "opt out", "band karo", "बंद करो"]) expect(isOptOutMessage(t), t).toBe(true);
    for (const t of ["Don't stop, this is great", "stopped by the office", "Can we stop by tomorrow?", ""]) expect(isOptOutMessage(t), t).toBe(false);
  });

  it("a STOP reply stops every loop to the contact and blocks future sends on that channel", async () => {
    const a = await createFollowup(user.id, parse({ contactName: "Opt", phone: "+919811000001", channels: ["whatsapp"], initialMessage: "One", intervalMinutes: 60 }));
    const b = await createFollowup(user.id, parse({ contactName: "Opt", phone: "+919811000001", channels: ["whatsapp"], initialMessage: "Two", intervalMinutes: 60 }));
    await processFollowup(a.id);
    const r = await recordInbound({ channel: "whatsapp", userIds: [user.id], fromAddress: "+919811000001", body: "STOP", provider: "whatsapp_cloud", providerMessageId: `wamid.stop.${Date.now()}` });
    expect(r.optedOut).toBe(true);
    for (const id of [a.id, b.id]) {
      const f = await reload(id);
      expect(f.status).toBe("cancelled");
      expect(f.status_reason).toBe("opted_out");
    }
    // New loops to that number are refused…
    await expect(
      createFollowup(user.id, parse({ contactName: "Opt", phone: "+919811000001", channels: ["whatsapp"], initialMessage: "Three", intervalMinutes: 60 })),
    ).rejects.toThrow(/opted out/);
    // …and an already-queued message is never sent.
    await sql`update followups set status = 'active', next_run_at = now() - interval '1 second' where id = ${a.id}`;
    const p = await processFollowup(a.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("failed");
    const last = (await msgs(a.id)).filter((m) => m.direction === "outbound").pop()!;
    expect(last.error_code).toBe("suppressed");
  });

  it("opting out of WhatsApp keeps the email side of a two-channel loop running", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Both", phone: "+919811000002", email: "both@x.test", channels: ["whatsapp", "email"], initialMessage: "Hi", intervalMinutes: 60 }));
    await recordInbound({ channel: "whatsapp", userIds: [user.id], fromAddress: "+919811000002", body: "stop", provider: "whatsapp_cloud", providerMessageId: `wamid.stop2.${Date.now()}` });
    const cur = await reload(f.id);
    expect(cur.status).toBe("active");
    expect(cur.channels).toEqual(["email"]);
  });
});

describe("email unsubscribe & bounces", () => {
  it("adds RFC 8058 headers and a footer link; one-click unsubscribe stops the loop", async () => {
    await saveIntegration(user.id, "email", "live", { provider: "smtp", fromEmail: "me@pingloop.test", smtpHost: "127.0.0.1", smtpPort: 1025 }, {});
    const to = `unsub-${Date.now()}@client.test`;
    const f = await createFollowup(user.id, parse({ contactName: "Unsub", email: to, channels: ["email"], subject: `Unsub ${Date.now()}`, initialMessage: "Hello there", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(r.messageIds[0])).toBe("sent");

    let found: { ID: string } | undefined;
    for (let i = 0; i < 20 && !found; i++) {
      found = ((await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json()) as { messages: { ID: string }[] }).messages[0];
      if (!found) await new Promise((res) => setTimeout(res, 150));
    }
    const headers = (await (await fetch(`${MAILPIT}/api/v1/message/${found!.ID}/headers`)).json()) as Record<string, string[]>;
    expect(headers["List-Unsubscribe-Post"]?.[0]).toBe("List-Unsubscribe=One-Click");
    const oneClick = headers["List-Unsubscribe"][0].replace(/^<|>$/g, "");
    const full = (await (await fetch(`${MAILPIT}/api/v1/message/${found!.ID}`)).json()) as { Text: string };
    expect(full.Text).toMatch(/Unsubscribe: http/);

    // Mail clients POST a form body to the one-click URL.
    const u = new URL(oneClick);
    const res = await app.inject({ method: "POST", url: u.pathname + u.search, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "List-Unsubscribe=One-Click" });
    expect(res.statusCode).toBe(200);
    expect((await reload(f.id)).status_reason).toBe("unsubscribed");
    const [s] = await sql`select reason from suppressions where user_id = ${user.id} and address = ${to}`;
    expect(s.reason).toBe("unsubscribe");
    // Info endpoint masks the address
    const info = await app.inject({ method: "GET", url: u.pathname + u.search });
    expect(info.json()).toMatchObject({ unsubscribed: true });
    expect(info.json().email).not.toContain(to.split("@")[0]);
  });

  it("rejects forged unsubscribe tokens", async () => {
    const real = unsubscribeToken(user.id, "victim@x.test");
    const forged = real.slice(0, -1) + (real.endsWith("A") ? "B" : "A"); // always differs from the real signature
    expect((await app.inject({ method: "POST", url: `/api/unsubscribe?token=${encodeURIComponent(forged)}` })).statusCode).toBe(400);
  });

  it("a Resend hard bounce suppresses the address and stops the loop", async () => {
    const secret = "whsec_" + Buffer.from("bounce-secret-0123456789").toString("base64");
    process.env.RESEND_WEBHOOK_SECRET = secret;
    const f = await createFollowup(user.id, parse({ contactName: "Bounce", email: "gone@nowhere.test", channels: ["email"], initialMessage: "Hi", intervalMinutes: 60 }));
    await sql`insert into messages (user_id, followup_id, contact_id, direction, channel, kind, attempt_no, body, to_address, status, provider, provider_message_id)
              values (${user.id}, ${f.id}, ${f.contact_id}, 'outbound', 'email', 'initial', 1, 'Hi', 'gone@nowhere.test', 'sent', 'resend', 're_bounce_1')`;
    const body = JSON.stringify({ type: "email.bounced", created_at: new Date().toISOString(), data: { email_id: "re_bounce_1", bounce: { message: "550 mailbox does not exist" } } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`b1.${ts}.${body}`).digest("base64");
    const res = await app.inject({ method: "POST", url: "/api/webhooks/email/resend", headers: { "content-type": "application/json", "svix-id": "b1", "svix-timestamp": ts, "svix-signature": `v1,${sig}` }, payload: body });
    expect(res.statusCode).toBe(200);
    expect((await reload(f.id)).status_reason).toBe("bounced");
    const [s] = await sql`select reason from suppressions where user_id = ${user.id} and address = 'gone@nowhere.test'`;
    expect(s.reason).toBe("hard_bounce");
    delete process.env.RESEND_WEBHOOK_SECRET;
  });
});

describe("abuse limits", () => {
  it("defers real sends over the daily cap instead of failing them", async () => {
    process.env.DAILY_SEND_LIMIT_PER_USER = "1";
    await saveIntegration(user.id, "email", "live", { provider: "smtp", fromEmail: "me@pingloop.test", smtpHost: "127.0.0.1", smtpPort: 1025 }, {});
    const a = await createFollowup(user.id, parse({ contactName: "Cap A", email: `cap-a-${Date.now()}@x.test`, channels: ["email"], initialMessage: "A", intervalMinutes: 60 }));
    const b = await createFollowup(user.id, parse({ contactName: "Cap B", email: `cap-b-${Date.now()}@x.test`, channels: ["email"], initialMessage: "B", intervalMinutes: 60 }));
    const ra = await processFollowup(a.id);
    const rb = await processFollowup(b.id);
    if (ra.outcome !== "sent" || rb.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(ra.messageIds[0])).toBe("sent");
    expect(await deliverMessage(rb.messageIds[0])).toBe("deferred");
    const [m] = await msgs(b.id);
    expect(m).toMatchObject({ status: "queued", error_code: "daily_limit", retry_count: 0 });
    expect(m.next_retry_at!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
  });

  it("caps open loops per account", async () => {
    process.env.MAX_ACTIVE_LOOPS_PER_USER = "2";
    for (let i = 0; i < 2; i++) await createFollowup(user.id, parse({ contactName: `L${i}`, phone: `+91981100010${i}`, channels: ["whatsapp"], initialMessage: `m${i}`, intervalMinutes: 60 }));
    await expect(createFollowup(user.id, parse({ contactName: "L3", phone: "+919811000109", channels: ["whatsapp"], initialMessage: "m3", intervalMinutes: 60 }))).rejects.toThrow(/maximum/);
  });

  it("honours Idempotency-Key so a retried POST creates one loop", async () => {
    const payload = { contactName: "Idem", phone: "+919811000200", channels: ["whatsapp"], initialMessage: "Once only", intervalMinutes: 60 };
    const headers = { cookie, "idempotency-key": `k-${Date.now()}` };
    const r1 = await app.inject({ method: "POST", url: "/api/followups", headers, payload });
    const r2 = await app.inject({ method: "POST", url: "/api/followups", headers, payload });
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r2.headers["idempotent-replayed"]).toBe("true");
    expect(r2.json().followup.id).toBe(r1.json().followup.id);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from followups where user_id = ${user.id}`;
    expect(n).toBe(1);
  });

  it("requires a verified email before a channel can go live", async () => {
    const live = { mode: "live", provider: "smtp", fromEmail: "me@pingloop.test", smtpHost: "127.0.0.1", smtpPort: 1025 };
    const denied = await app.inject({ method: "PUT", url: "/api/integrations/email", headers: { cookie }, payload: live });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().details.code).toBe("email_unverified");
    await sql`update users set email_verified_at = now() where id = ${user.id}`;
    const ok = await app.inject({ method: "PUT", url: "/api/integrations/email", headers: { cookie }, payload: live });
    expect(ok.statusCode).toBe(200);
    await sql`update users set email_verified_at = null where id = ${user.id}`;
  });
});

describe("do-not-contact list API & audit log", () => {
  it("adds, lists and removes entries, scoped to the owner", async () => {
    expect((await app.inject({ method: "POST", url: "/api/suppressions", headers: { cookie }, payload: { channel: "whatsapp", address: "+44 7700 900999" } })).statusCode).toBe(201);
    const list = await app.inject({ method: "GET", url: "/api/suppressions", headers: { cookie } });
    const item = list.json().items[0];
    expect(item).toMatchObject({ channel: "whatsapp", address: "+447700900999", reason: "manual" });
    const other = await createTestUser();
    const otherCookie = await login(other, "10.88.0.2");
    expect((await app.inject({ method: "DELETE", url: `/api/suppressions/${item.id}`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/suppressions/${item.id}`, headers: { cookie } })).statusCode).toBe(200);
    await deleteTestUser(other.id);
  });

  it("records logins and failed logins", async () => {
    await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: "wrong-password-1" }, remoteAddress: "10.88.1.1" });
    await login(user, "10.88.1.2");
    const events = await sql<{ event: string }[]>`select event from audit_log where user_id = ${user.id} order by id desc limit 5`;
    expect(events.map((e) => e.event)).toEqual(expect.arrayContaining(["login", "login_failed"]));
  });
});
