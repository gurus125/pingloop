import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { sql, closeSql } from "@server/db";
import { createFollowup, applyFollowupAction } from "@server/data/followups";
import { processFollowup, deliverMessage, sweep, claimDueFollowups } from "@server/engine/core";
import { recordInbound, applyStatusUpdate } from "@server/engine/inbound";
import { saveIntegration } from "@server/channels/integrations";
import { createFollowupSchema } from "@server/validation";
import type { Followup, Message } from "@shared/types";
import { createTestUser, deleteTestUser, makeDue } from "../helpers";

// ---- Fake Meta Graph API (contract test for our WhatsApp client) -------------
type Handler = (body: Record<string, unknown>) => { status: number; json: unknown };
let graphHandler: Handler = () => ({ status: 200, json: { messages: [{ id: "wamid.default" }] } });
const graphRequests: Array<{ url: string; auth: string | undefined; body: Record<string, unknown> }> = [];
let server: http.Server;

let userId: string;

function parse(v: Record<string, unknown>) {
  return createFollowupSchema.parse(v);
}

async function messagesOf(followupId: string) {
  return sql<Message[]>`select * from messages where followup_id = ${followupId} order by attempt_no, channel`;
}
async function reload(id: string) {
  const [f] = await sql<Followup[]>`select * from followups where id = ${id}`;
  return f;
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const body = data ? JSON.parse(data) : {};
      graphRequests.push({ url: req.url ?? "", auth: req.headers.authorization, body });
      const r = graphHandler(body);
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.WHATSAPP_GRAPH_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const u = await createTestUser();
  userId = u.id;
});

afterAll(async () => {
  await deleteTestUser(userId);
  server.close();
  await closeSql();
});

beforeEach(async () => {
  graphRequests.length = 0;
  graphHandler = () => ({ status: 200, json: { messages: [{ id: `wamid.${Math.random().toString(36).slice(2)}` }] } });
  await sql`delete from followups where user_id = ${userId}`;
  await sql`delete from contacts where user_id = ${userId}`;
  await sql`delete from integrations where user_id = ${userId}`;
});

describe("follow-up engine (mock mode)", () => {
  it("sends the initial message, schedules the next attempt and records it as simulated", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Asha", phone: "+919876543210", channels: ["whatsapp"], initialMessage: "Hi Asha", followupMessage: "Gentle nudge", intervalMinutes: 60, maxAttempts: 3 }),
    );
    expect(f.status).toBe("active");
    expect(f.attempts_made).toBe(0);

    const r = await processFollowup(f.id);
    expect(r.outcome).toBe("sent");
    if (r.outcome !== "sent") return;
    expect(r.attemptNo).toBe(1);
    for (const id of r.messageIds) expect(await deliverMessage(id)).toBe("simulated");

    const after = await reload(f.id);
    expect(after.attempts_made).toBe(1);
    const gapMin = (after.next_run_at!.getTime() - after.last_attempt_at!.getTime()) / 60000;
    expect(Math.round(gapMin)).toBe(60);

    const msgs = await messagesOf(f.id);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ status: "simulated", is_mock: true, provider: "mock", body: "Hi Asha", kind: "initial" });
    expect(msgs[0].delivered_at).toBeNull(); // never invent delivery

    // Second attempt uses the follow-up text.
    await makeDue(f.id);
    const r2 = await processFollowup(f.id);
    expect(r2.outcome).toBe("sent");
    const msgs2 = await messagesOf(f.id);
    expect(msgs2.map((m) => m.body)).toEqual(["Hi Asha", "Gentle nudge"]);
    expect(msgs2[1].kind).toBe("followup");
  });

  it("is idempotent under concurrent processing (duplicate prevention)", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Ben", email: "ben@example.com", phone: "+14155550100", channels: ["whatsapp", "email"], initialMessage: "Hello", intervalMinutes: 30 }),
    );
    const results = await Promise.all([processFollowup(f.id), processFollowup(f.id), processFollowup(f.id)]);
    expect(results.filter((r) => r.outcome === "sent")).toHaveLength(1);
    const msgs = await messagesOf(f.id);
    expect(msgs).toHaveLength(2); // one per channel
    expect((await reload(f.id)).attempts_made).toBe(1);

    // Delivering the same message twice sends once.
    const [a, b] = await Promise.all([deliverMessage(msgs[0].id), deliverMessage(msgs[0].id)]);
    expect([a, b].sort()).toEqual(["simulated", "skipped"]);
  });

  it("rejects an identical follow-up created twice in a row", async () => {
    const input = parse({ contactName: "Cara", phone: "+447700900123", channels: ["whatsapp"], initialMessage: "Same", intervalMinutes: 60 });
    await createFollowup(userId, input);
    await expect(createFollowup(userId, input)).rejects.toThrow(/identical/);
  });

  it("expires at the deadline and never sends after it", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Dev", phone: "+919000000001", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60, maxAttempts: 10, deadline: new Date(Date.now() + 90 * 60_000) }),
    );
    await processFollowup(f.id);
    let cur = await reload(f.id);
    // Next run (60 min) is before the deadline (90 min).
    expect(cur.next_run_at!.getTime()).toBeLessThan(cur.deadline!.getTime());
    // Move the clock past the deadline.
    await sql`update followups set start_at = now() - interval '3 hours', deadline = now() - interval '1 minute', next_run_at = now() - interval '1 second' where id = ${f.id}`;
    const r = await processFollowup(f.id);
    expect(r.outcome).toBe("expired");
    cur = await reload(f.id);
    expect(cur.status).toBe("expired");
    expect(cur.status_reason).toBe("deadline");
    expect(cur.next_run_at).toBeNull();
    expect(await messagesOf(f.id)).toHaveLength(1);
  });

  it("clamps the next run to the deadline", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Eve", phone: "+919000000002", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 120, maxAttempts: 5, deadline: new Date(Date.now() + 30 * 60_000) }),
    );
    await processFollowup(f.id);
    const cur = await reload(f.id);
    expect(cur.next_run_at!.getTime()).toBe(cur.deadline!.getTime());
  });

  it("stops after max attempts and expires after the final wait", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Finn", phone: "+919000000003", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 10, maxAttempts: 2 }),
    );
    await processFollowup(f.id);
    await makeDue(f.id);
    await processFollowup(f.id);
    expect((await reload(f.id)).attempts_made).toBe(2);
    await makeDue(f.id);
    const r = await processFollowup(f.id);
    expect(r).toMatchObject({ outcome: "expired" });
    const cur = await reload(f.id);
    expect(cur.status).toBe("expired");
    expect(cur.status_reason).toBe("max_attempts");
    expect(await messagesOf(f.id)).toHaveLength(2);
  });

  it("pause blocks sends, resume makes an overdue loop due immediately", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Gita", phone: "+919000000004", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 10 }),
    );
    await applyFollowupAction(userId, f.id, "pause");
    expect((await processFollowup(f.id)).outcome).toBe("skipped");
    expect(await messagesOf(f.id)).toHaveLength(0);
    await sql`update followups set next_run_at = now() - interval '1 hour' where id = ${f.id}`;
    const resumed = await applyFollowupAction(userId, f.id, "resume");
    expect(resumed.status).toBe("active");
    expect(resumed.next_run_at!.getTime()).toBeGreaterThan(Date.now() - 5_000);
    expect((await processFollowup(f.id)).outcome).toBe("sent");
  });

  it("cancel stops queued messages from being sent", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Hari", phone: "+919000000005", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 10 }),
    );
    const r = await processFollowup(f.id);
    await applyFollowupAction(userId, f.id, "cancel");
    if (r.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(r.messageIds[0])).toBe("failed");
    const [m] = await messagesOf(f.id);
    expect(m.error_code).toBe("cancelled");
    expect((await processFollowup(f.id)).outcome).toBe("skipped");
  });

  it("a reply completes the loop and stops further follow-ups", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Ira", phone: "+919000000006", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 10 }),
    );
    await processFollowup(f.id);
    const inbound = await recordInbound({
      channel: "whatsapp",
      userIds: [userId],
      fromAddress: "+919000000006",
      body: "Got it, thanks!",
      provider: "whatsapp_cloud",
      providerMessageId: "wamid.inbound1",
    });
    expect(inbound).toMatchObject({ matched: true, followupId: f.id, completedFollowup: true });
    const cur = await reload(f.id);
    expect(cur.status).toBe("completed");
    expect(cur.status_reason).toBe("replied");
    expect(cur.replied_at).not.toBeNull();
    // Webhook retries are de-duplicated.
    const again = await recordInbound({
      channel: "whatsapp",
      userIds: [userId],
      fromAddress: "+919000000006",
      body: "Got it, thanks!",
      provider: "whatsapp_cloud",
      providerMessageId: "wamid.inbound1",
    });
    expect(again.duplicate).toBe(true);
    await makeDue(f.id);
    expect((await processFollowup(f.id)).outcome).toBe("skipped");
  });

  it("sweep() leases due loops so parallel sweepers never double-claim", async () => {
    const f = await createFollowup(
      userId,
      parse({ contactName: "Jai", phone: "+919000000007", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 10 }),
    );
    const [a, b] = await Promise.all([claimDueFollowups(10), claimDueFollowups(10)]);
    const claimed = [...a, ...b].filter((x) => x.id === f.id);
    expect(claimed).toHaveLength(1);
    await sql`update followups set lease_until = null where id = ${f.id}`;
    const r = await sweep({ inline: true });
    expect(r.processed).toBeGreaterThanOrEqual(1);
    const msgs = await messagesOf(f.id);
    expect(msgs[0].status).toBe("simulated");
  });
});

describe("WhatsApp Cloud API (live mode against a fake Graph server)", () => {
  beforeEach(async () => {
    await saveIntegration(userId, "whatsapp", "live", { phoneNumberId: "1234567890" }, { accessToken: "EAATESTTOKEN" });
  });

  it("sends a text message with the documented payload and tracks delivery receipts", async () => {
    graphHandler = () => ({ status: 200, json: { messaging_product: "whatsapp", messages: [{ id: "wamid.LIVE1" }] } });
    const f = await createFollowup(
      userId,
      parse({ contactName: "Kim", phone: "+919811122233", channels: ["whatsapp"], initialMessage: "Invoice #42 is due", intervalMinutes: 60 }),
    );
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(r.messageIds[0])).toBe("sent");
    expect(graphRequests).toHaveLength(1);
    expect(graphRequests[0].url).toBe("/v23.0/1234567890/messages");
    expect(graphRequests[0].auth).toBe("Bearer EAATESTTOKEN");
    expect(graphRequests[0].body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919811122233",
      type: "text",
      text: { preview_url: false, body: "Invoice #42 is due" },
    });
    let [m] = await messagesOf(f.id);
    expect(m).toMatchObject({ status: "sent", provider: "whatsapp_cloud", provider_message_id: "wamid.LIVE1", is_mock: false });

    expect(await applyStatusUpdate({ provider: "whatsapp_cloud", providerMessageId: "wamid.LIVE1", status: "delivered", at: new Date() })).toBe("updated");
    expect(await applyStatusUpdate({ provider: "whatsapp_cloud", providerMessageId: "wamid.LIVE1", status: "read", at: new Date() })).toBe("updated");
    // Out-of-order "delivered" after "read" is ignored.
    expect(await applyStatusUpdate({ provider: "whatsapp_cloud", providerMessageId: "wamid.LIVE1", status: "delivered", at: new Date() })).toBe("ignored");
    [m] = await messagesOf(f.id);
    expect(m.status).toBe("read");
    expect(m.read_at).not.toBeNull();
  });

  it("uses an approved template when template mode is on", async () => {
    await saveIntegration(
      userId,
      "whatsapp",
      "live",
      { phoneNumberId: "1234567890", useTemplate: true, templateName: "follow_up", templateLanguage: "en_US", templateHasBodyParam: true },
      {},
    );
    const f = await createFollowup(userId, parse({ contactName: "Lee", phone: "+919811122234", channels: ["whatsapp"], initialMessage: "Checking in", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(r.messageIds[0]);
    expect(graphRequests[0].body).toMatchObject({
      type: "template",
      template: { name: "follow_up", language: { code: "en_US" }, components: [{ type: "body", parameters: [{ type: "text", text: "Checking in" }] }] },
    });
  });

  it("fails permanently on a non-retryable error with a helpful hint and stops the loop", async () => {
    graphHandler = () => ({ status: 400, json: { error: { message: "Re-engagement message", code: 131047, error_data: { details: "Message failed to send because more than 24 hours have passed" } } } });
    const f = await createFollowup(userId, parse({ contactName: "Mo", phone: "+919811122235", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(r.messageIds[0])).toBe("failed");
    const [m] = await messagesOf(f.id);
    expect(m.status).toBe("failed");
    expect(m.error_code).toBe("131047");
    expect(m.error_message).toMatch(/template/i);
    const cur = await reload(f.id);
    expect(cur.status).toBe("failed");
  });

  it("retries transient errors with backoff, then succeeds", async () => {
    let calls = 0;
    graphHandler = () => (++calls === 1 ? { status: 503, json: { error: { message: "Service unavailable", code: 2 } } } : { status: 200, json: { messages: [{ id: "wamid.RETRY" }] } });
    const f = await createFollowup(userId, parse({ contactName: "Nia", phone: "+919811122236", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(r.messageIds[0])).toBe("retry");
    let [m] = await messagesOf(f.id);
    expect(m).toMatchObject({ status: "queued", retry_count: 1 });
    expect(m.next_retry_at!.getTime()).toBeGreaterThan(Date.now());
    // Not yet time: deliver is a no-op.
    expect(await deliverMessage(m.id)).toBe("skipped");
    await sql`update messages set next_retry_at = now() - interval '1 second' where id = ${m.id}`;
    expect(await deliverMessage(m.id)).toBe("sent");
    [m] = await messagesOf(f.id);
    expect(m).toMatchObject({ status: "sent", provider_message_id: "wamid.RETRY", retry_count: 1 });
  });

  it("matches a WhatsApp reply to the exact message via context id", async () => {
    graphHandler = () => ({ status: 200, json: { messages: [{ id: "wamid.CTX" }] } });
    const f = await createFollowup(userId, parse({ contactName: "Om", phone: "+919811122237", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    if (r.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(r.messageIds[0]);
    const res = await recordInbound({
      channel: "whatsapp",
      userIds: [userId],
      fromAddress: "+10000000000", // different number; context id still matches the thread
      body: "Yes",
      provider: "whatsapp_cloud",
      providerMessageId: "wamid.REPLY",
      replyToProviderMessageId: "wamid.CTX",
    });
    expect(res.followupId).toBe(f.id);
  });
});
