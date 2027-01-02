import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, sweep } from "@server/engine/core";
import { recordInbound } from "@server/engine/inbound";
import { runRetention } from "@server/retention";
import type { Followup } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let cookie = "";
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);
const reload = async (id: string) => (await sql<(Followup & { deleted_at: Date | null })[]>`select * from followups where id = ${id}`)[0];

beforeAll(async () => {
  app = await buildApp();
  user = await createTestUser();
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: user.email, password: user.password }, remoteAddress: "10.11.0.1" });
  cookie = `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await app.close();
  await closeSql();
});
beforeEach(async () => {
  await sql`delete from followups where user_id = ${user.id}`;
  await sql`delete from contacts where user_id = ${user.id}`;
});

const del = (id: string) => app.inject({ method: "DELETE", url: `/api/followups/${id}`, headers: { cookie } });
const restore = (id: string) => app.inject({ method: "POST", url: `/api/followups/${id}/restore`, headers: { cookie } });

describe("soft delete with undo (DB-06)", () => {
  it("hides a deleted loop everywhere and stops it from sending", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Del", phone: "+919877000001", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await processFollowup(f.id);
    expect((await del(f.id)).statusCode).toBe(200);

    expect((await app.inject({ method: "GET", url: `/api/followups/${f.id}`, headers: { cookie } })).statusCode).toBe(404);
    const all = (await app.inject({ method: "GET", url: "/api/followups?filter=all", headers: { cookie } })).json().items;
    expect(all).toHaveLength(0);
    const trash = (await app.inject({ method: "GET", url: "/api/followups?filter=deleted", headers: { cookie } })).json().items;
    expect(trash.map((x: { id: string }) => x.id)).toEqual([f.id]);
    const dash = (await app.inject({ method: "GET", url: "/api/dashboard", headers: { cookie } })).json();
    expect(dash.stats.total).toBe(0);
    expect(dash.upcoming).toHaveLength(0);
    const contacts = (await app.inject({ method: "GET", url: "/api/contacts", headers: { cookie } })).json().items;
    expect(contacts[0]).toMatchObject({ open_loops: 0, total_loops: 0 });
    const history = (await app.inject({ method: "GET", url: "/api/messages", headers: { cookie } })).json().items;
    expect(history).toHaveLength(0);
    // Actions on a deleted loop are refused; the engine never sends it.
    expect((await app.inject({ method: "POST", url: `/api/followups/${f.id}/actions`, headers: { cookie }, payload: { action: "send_now" } })).statusCode).toBe(404);
    await sql`update followups set next_run_at = now() - interval '1 second' where id = ${f.id}`;
    await sweep({ inline: true });
    expect(await sql`select 1 from messages where followup_id = ${f.id}`).toHaveLength(1); // only the pre-delete message
    // Deleting twice is a 404.
    expect((await del(f.id)).statusCode).toBe(404);
  });

  it("restores the exact previous state; an overdue active loop becomes due", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Undo", phone: "+919877000002", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await processFollowup(f.id);
    const before = await reload(f.id);
    await del(f.id);
    const mid = await reload(f.id);
    expect(mid).toMatchObject({ status: "cancelled", status_reason: "deleted", next_run_at: null });
    expect(mid.deleted_at).not.toBeNull();

    const r = await restore(f.id);
    expect(r.statusCode).toBe(200);
    const after = await reload(f.id);
    expect(after).toMatchObject({ status: "active", status_reason: null, attempts_made: 1, deleted_at: null });
    expect(after.next_run_at!.getTime()).toBe(before.next_run_at!.getTime()); // future schedule preserved
    expect((await app.inject({ method: "GET", url: `/api/followups/${f.id}`, headers: { cookie } })).statusCode).toBe(200);

    // A completed loop comes back completed (not re-activated).
    await sql`update followups set status = 'completed', status_reason = 'replied', next_run_at = null, completed_at = now() where id = ${f.id}`;
    await del(f.id);
    await restore(f.id);
    expect(await reload(f.id)).toMatchObject({ status: "completed", status_reason: "replied", next_run_at: null });
  });

  it("records a reply to a deleted loop for the contact without attaching it to the loop", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Late", phone: "+919877000003", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    await del(f.id);
    const r = await recordInbound({ channel: "whatsapp", userIds: [user.id], fromAddress: "+919877000003", body: "Sorry, late reply", provider: "mock", providerMessageId: `late-${Date.now()}`, isMock: true, replyToMessageIds: p.messageIds });
    expect(r).toMatchObject({ matched: true, followupId: null });
    const [m] = await sql<{ followup_id: string | null; contact_id: string }[]>`select followup_id, contact_id from messages where id = ${r.messageId!}`;
    expect(m).toMatchObject({ followup_id: null, contact_id: f.contact_id });
  });

  it("can't be restored after 30 days, and the retention job purges it", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Old", phone: "+919877000004", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await del(f.id);
    await sql`update followups set deleted_at = now() - interval '31 days' where id = ${f.id}`;
    expect((await restore(f.id)).statusCode).toBe(404);
    const trash = (await app.inject({ method: "GET", url: "/api/followups?filter=deleted", headers: { cookie } })).json().items;
    expect(trash).toHaveLength(0);
    const r = await runRetention();
    expect(r.deletedLoops).toBeGreaterThanOrEqual(1);
    expect(await reload(f.id)).toBeUndefined();
  });

  it("another user can't restore or see someone else's deleted loop", async () => {
    const f = await createFollowup(user.id, parse({ contactName: "Mine", phone: "+919877000005", channels: ["whatsapp"], initialMessage: "Hi", intervalMinutes: 60 }));
    await del(f.id);
    const other = await createTestUser();
    const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: other.email, password: other.password }, remoteAddress: "10.11.0.2" });
    const otherCookie = `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
    expect((await app.inject({ method: "POST", url: `/api/followups/${f.id}/restore`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/followups?filter=deleted", headers: { cookie: otherCookie } })).json().items).toHaveLength(0);
    await deleteTestUser(other.id);
  });
});
