import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup, applyFollowupAction } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup } from "@server/engine/core";
import { recordInbound } from "@server/engine/inbound";
import { saveIntegration } from "@server/channels/integrations";
import type { Followup, Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let cookie = "";
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);
const reload = async (id: string) => (await sql<Followup[]>`select * from followups where id = ${id}`)[0];

async function login(ip: string, ua = "vitest") {
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: ip, headers: { "user-agent": ua } });
  return `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
}

beforeAll(async () => {
  app = await buildApp();
  user = await createTestUser();
  cookie = await login("10.66.0.1");
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  await closeSql();
});
beforeEach(async () => {
  await sql`delete from followups where user_id = ${user.id}`;
  await sql`delete from contacts where user_id = ${user.id}`;
  await sql`update profiles set quiet_hours_start = null, quiet_hours_end = null, business_days_only = false, timezone = 'UTC' where id = ${user.id}`;
});

describe("variables and send windows in the engine", () => {
  it("renders {{first_name}} in the sent body and subject", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Rahul Kapoor", email: "rk@x.test", channels: ["email"], subject: "Proposal for {{first_name}}", initialMessage: "Hi {{first_name}}, any news?", intervalMinutes: 60 }));
    await processFollowup(f.id);
    const [m] = await sql<Message[]>`select * from messages where followup_id = ${f.id}`;
    expect(m.body).toBe("Hi Rahul, any news?");
    expect(m.subject).toBe("Proposal for Rahul");
  });

  it("defers a due message that falls in quiet hours, and 'send now' overrides once", async () => {
    const nowMin = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    const start = (nowMin + 1440 - 60) % 1440;
    const end = (nowMin + 120) % 1440;
    await sql`update profiles set quiet_hours_start = ${start}, quiet_hours_end = ${end} where id = ${user.id}`;
    const f = await createFollowup(user.id, parse({ contactName: "Quiet", phone: "+919822000001", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const r = await processFollowup(f.id);
    expect(r).toMatchObject({ outcome: "skipped", reason: "outside_send_window" });
    const cur = await reload(f.id);
    expect(cur.attempts_made).toBe(0);
    const delayMin = (cur.next_run_at!.getTime() - Date.now()) / 60000;
    expect(delayMin).toBeGreaterThan(100);
    expect(delayMin).toBeLessThan(125);

    await applyFollowupAction(user.id, f.id, "send_now");
    expect((await processFollowup(f.id)).outcome).toBe("sent");
    expect((await reload(f.id)).attempts_made).toBe(1);
  });

  it("never defers past the deadline", async () => {
    const nowMin = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    await sql`update profiles set quiet_hours_start = ${(nowMin + 1380) % 1440}, quiet_hours_end = ${(nowMin + 180) % 1440} where id = ${user.id}`;
    const f = await createFollowup(user.id, parse({ contactName: "Dl", phone: "+919822000002", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60, deadline: new Date(Date.now() + 30 * 60_000) }));
    await processFollowup(f.id);
    const cur = await reload(f.id);
    expect(cur.next_run_at!.getTime()).toBe(cur.deadline!.getTime());
  });
});

describe("account features", () => {
  it("lists devices and revokes one / all others", async () => {
    const phone = await login("10.66.0.2", "Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile");
    const list = await app.inject({ method: "GET", url: "/api/auth/sessions", headers: { cookie } });
    const items = list.json().items as { id: string; current: boolean }[];
    expect(items.filter((i) => i.current)).toHaveLength(1);
    const other = items.find((i) => !i.current)!;
    expect((await app.inject({ method: "DELETE", url: `/api/auth/sessions/${other.id}`, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: phone } })).statusCode).toBe(401);
    await login("10.66.0.3");
    await login("10.66.0.4");
    const r = await app.inject({ method: "POST", url: "/api/auth/sessions/revoke-others", headers: { cookie } });
    expect(r.json().revoked).toBeGreaterThanOrEqual(2);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).statusCode).toBe(200);
  });

  it("exports all data without channel secrets", async () => {
    await saveIntegration(user.id, "whatsapp", "live", { phoneNumberId: "123" }, { accessToken: "EAA-SUPER-SECRET-TOKEN" });
    await createFollowup(user.id, parse({ contactName: "Export", phone: "+919822000003", channels: ["whatsapp"], initialMessage: "Exported message", intervalMinutes: 60 }));
    const res = await app.inject({ method: "GET", url: "/api/account/export", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="pingloop-export-/);
    expect(res.body).not.toContain("EAA-SUPER-SECRET-TOKEN");
    expect(res.body).not.toContain("password_hash");
    const data = res.json();
    expect(data.followups[0].initial_message).toBe("Exported message");
    expect(data.integrations[0]).toMatchObject({ type: "whatsapp", mode: "live" });
    await sql`delete from integrations where user_id = ${user.id}`;
  });

  it("exports CSV with spreadsheet-formula injection neutralised", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "=HYPERLINK(\"x\")", phone: "+919822000004", channels: ["whatsapp"], initialMessage: "=cmd|' /C calc'!A0, with \"quotes\"", intervalMinutes: 60 }));
    await processFollowup(f.id);
    const res = await app.inject({ method: "GET", url: "/api/messages/export.csv", headers: { cookie } });
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.body).toContain(`"'=cmd|' /C calc'!A0, with ""quotes"""`);
    expect(res.body).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it("saves, lists and deletes message templates", async () => {
    const a = await app.inject({ method: "POST", url: "/api/templates", headers: { cookie }, payload: { name: "Invoice nudge", body: "Hi {{first_name}}, invoice reminder" } });
    expect(a.statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: "/api/templates", headers: { cookie }, payload: { name: "Invoice nudge", body: "dup" } })).statusCode).toBe(409);
    const list = await app.inject({ method: "GET", url: "/api/templates", headers: { cookie } });
    expect(list.json().items.map((t: { name: string }) => t.name)).toContain("Invoice nudge");
    expect((await app.inject({ method: "DELETE", url: `/api/templates/${a.json().template.id}`, headers: { cookie } })).statusCode).toBe(200);
  });

  it("paginates history with a cursor", async () => {
    for (let i = 0; i < 3; i++) {
      const f = await createFollowup(user.id, parse({ contactName: `P${i}`, phone: `+91982200010${i}`, channels: ["whatsapp"], initialMessage: `page ${i}`, intervalMinutes: 60 }));
      await processFollowup(f.id);
    }
    const p1 = await app.inject({ method: "GET", url: "/api/messages?limit=2", headers: { cookie } });
    expect(p1.json().items).toHaveLength(2);
    const cursor = p1.json().nextCursor;
    expect(cursor).toBeTruthy();
    const p2 = await app.inject({ method: "GET", url: `/api/messages?limit=2&before=${encodeURIComponent(cursor)}`, headers: { cookie } });
    const ids1 = p1.json().items.map((m: { id: string }) => m.id);
    expect(p2.json().items.every((m: { id: string }) => !ids1.includes(m.id))).toBe(true);
  });

  it("dashboard reports onboarding progress and latest replies", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Dash", phone: "+919822000200", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await processFollowup(f.id);
    await recordInbound({ channel: "whatsapp", userIds: [user.id], fromAddress: "+919822000200", body: "Sounds good", provider: "mock", providerMessageId: `m-${Date.now()}`, isMock: true });
    const d = (await app.inject({ method: "GET", url: "/api/dashboard", headers: { cookie } })).json();
    expect(d.onboarding).toEqual({ emailVerified: false, hasLiveChannel: false, hasLoop: true });
    expect(d.recentReplies[0]).toMatchObject({ body: "Sounds good", contact_name: "Dash", is_mock: true });
  });

  it("imports contacts from CSV with flexible headers, dedupe and per-row errors", async () => {
    await app.inject({ method: "POST", url: "/api/contacts", headers: { cookie }, payload: { name: "Existing", phone: "+919822000900" } });
    const csv = [
      "Full Name,Mobile,E-mail,Notes",
      'Asha Rao,+91 98220 00901,asha@x.test,"VIP, prefers WhatsApp"',
      "Existing,+919822000900,existing@x.test,",
      "No Address,,,",
      "Bad Phone,98220,,",
      '"Quote ""Q"" Person",,q@x.test,',
    ].join("\r\n");
    const res = await app.inject({ method: "POST", url: "/api/contacts/import", headers: { cookie }, payload: { csv } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ created: 2, updated: 1, skipped: 0, errorCount: 2 });
    expect(res.json().errors.map((e: { row: number }) => e.row)).toEqual([4, 5]);
    const list = (await app.inject({ method: "GET", url: "/api/contacts", headers: { cookie } })).json().items as { name: string; phone: string | null; email: string | null; notes: string | null }[];
    expect(list.find((c) => c.name === "Asha Rao")).toMatchObject({ phone: "+919822000901", email: "asha@x.test", notes: "VIP, prefers WhatsApp" });
    expect(list.find((c) => c.name === "Existing")!.email).toBe("existing@x.test"); // filled in, not duplicated
    expect(list.find((c) => c.name === 'Quote "Q" Person')).toBeTruthy();
    const noHeader = await app.inject({ method: "POST", url: "/api/contacts/import", headers: { cookie }, payload: { csv: "a,b\n1,2" } });
    expect(noHeader.statusCode).toBe(422);
  });

  it("profile updates keep fields that weren't sent and store quiet hours", async () => {
    await app.inject({ method: "PUT", url: "/api/profile", headers: { cookie }, payload: { timezone: "UTC", fullName: "Keep Me" } });
    const r = await app.inject({ method: "PUT", url: "/api/profile", headers: { cookie }, payload: { timezone: "Asia/Kolkata", quietHoursStart: 1290, quietHoursEnd: 480, businessDaysOnly: true, emailSignature: "— Keep" } });
    expect(r.json().profile).toMatchObject({ full_name: "Keep Me", timezone: "Asia/Kolkata", quiet_hours_start: 1290, quiet_hours_end: 480, business_days_only: true, email_signature: "— Keep" });
  });
});
