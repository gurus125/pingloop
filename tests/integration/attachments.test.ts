import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { buildApp } from "@server/app";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, deliverMessage } from "@server/engine/core";
import { saveIntegration } from "@server/channels/integrations";
import { runRetention } from "@server/retention";
import type { Message } from "@shared/types";
import { createTestUser, deleteTestUser, makeDue } from "../helpers";

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const MAILPIT_SMTP_PORT = Number(process.env.MAILPIT_SMTP_PORT ?? 1025);

// Smallest valid files: a 1x1 PNG and a minimal PDF.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

// Fake Graph API: records media uploads (multipart) and message sends (JSON).
const uploads: Array<{ url: string; contentType: string; bytes: number; body: string }> = [];
const sends: Array<Record<string, unknown>> = [];
let graph: http.Server;
let app: FastifyInstance;
let user: { id: string; email: string; password: string };
let other: { id: string; email: string; password: string };
let cookie = "";
let otherCookie = "";
const parse = (v: Record<string, unknown>) => createFollowupSchema.parse(v);
const msgs = (fid: string) => sql<Message[]>`select * from messages where followup_id = ${fid} order by attempt_no, created_at`;

async function login(u: { email: string; password: string }, ip: string) {
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: u.password }, remoteAddress: ip });
  return `pl_session=${r.cookies.find((c) => c.name === "pl_session")!.value}`;
}

function upload(data: Buffer, opts: { type?: string; name?: string; cookie?: string } = {}) {
  return app.inject({
    method: "POST",
    url: "/api/attachments",
    headers: {
      "content-type": opts.type ?? "application/octet-stream",
      ...(opts.name !== undefined ? { "x-filename": encodeURIComponent(opts.name) } : {}),
      ...(opts.cookie !== "" ? { cookie: opts.cookie ?? cookie } : {}),
      origin: "http://localhost:3000",
    },
    payload: data,
  });
}

async function whatsappLive(extra: Record<string, unknown> = {}) {
  await saveIntegration(
    user.id,
    "whatsapp",
    "live",
    { phoneNumberId: "555000", templateName: "follow_up", templateLanguage: "en_US", templateHasBodyParam: true, useTemplate: false, ...extra },
    { accessToken: "EAA-MEDIA" },
  );
}

beforeAll(async () => {
  graph = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url!.endsWith("/media")) {
        uploads.push({ url: req.url!, contentType: String(req.headers["content-type"]), bytes: raw.length, body: raw.toString("latin1") });
        return res.end(JSON.stringify({ id: `media-${uploads.length}` }));
      }
      sends.push(JSON.parse(raw.toString() || "{}"));
      res.end(JSON.stringify({ messages: [{ id: `wamid.media.${sends.length}` }] }));
    });
  });
  await new Promise<void>((r) => graph.listen(0, "127.0.0.1", r));
  process.env.WHATSAPP_GRAPH_BASE_URL = `http://127.0.0.1:${(graph.address() as AddressInfo).port}`;
  app = await buildApp();
  user = await createTestUser();
  other = await createTestUser();
  cookie = await login(user, "10.61.0.1");
  otherCookie = await login(other, "10.61.0.2");
});
afterAll(async () => {
  await deleteTestUser(user.id);
  await deleteTestUser(other.id);
  await app.close();
  graph.close();
  await closeSql();
});
beforeEach(async () => {
  uploads.length = 0;
  sends.length = 0;
  await sql`delete from followups where user_id = ${user.id}`;
  await sql`delete from contacts where user_id = ${user.id}`;
  await sql`delete from integrations where user_id = ${user.id}`;
});

describe("uploads (WA-05)", () => {
  it("accepts JPEG/PNG/PDF by their bytes, cleans the name, and rejects everything else", async () => {
    const ok = await upload(PNG, { type: "image/png", name: "../../Screenshot 1.PNG" });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().attachment).toMatchObject({ filename: "Screenshot 1.png", mime_type: "image/png", size_bytes: PNG.length });

    const pdf = await upload(PDF, { name: "Quote – März.pdf" }); // octet-stream + non-ASCII name
    expect(pdf.statusCode).toBe(201);
    expect(pdf.json().attachment).toMatchObject({ filename: "Quote – März.pdf", mime_type: "application/pdf" });

    const spoofed = await upload(Buffer.from("<html><script>alert(1)</script></html>"), { type: "image/png", name: "x.png" });
    expect(spoofed.statusCode).toBe(415);
    const big = await upload(Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]), { type: "application/pdf" });
    expect(big.statusCode).toBe(413);
    const multipart = await app.inject({ method: "POST", url: "/api/attachments", headers: { cookie, "content-type": "multipart/form-data; boundary=x", origin: "http://localhost:3000" }, payload: "--x--" });
    expect(multipart.statusCode).toBe(415);
    const anon = await upload(PNG, { type: "image/png", cookie: "" });
    expect(anon.statusCode).toBe(401);
    const crossSite = await app.inject({ method: "POST", url: "/api/attachments", headers: { cookie, "content-type": "image/png", origin: "https://evil.example" }, payload: PNG });
    expect(crossSite.statusCode).toBe(403);
  });

  it("enforces the per-user storage quota", async () => {
    process.env.ATTACHMENT_QUOTA_MB = "1";
    try {
      await sql`delete from attachments where user_id = ${user.id}`;
      const chunk = Buffer.concat([PDF, Buffer.alloc(600 * 1024)]);
      expect((await upload(chunk)).statusCode).toBe(201);
      const second = await upload(chunk);
      expect(second.statusCode).toBe(413);
      expect(second.json().error).toMatch(/storage is full/);
    } finally {
      delete process.env.ATTACHMENT_QUOTA_MB;
      await sql`delete from attachments where user_id = ${user.id}`;
    }
  });

  it("serves files only to their owner, sandboxed; PDFs download, images display inline", async () => {
    const png = (await upload(PNG, { type: "image/png", name: "pic.png" })).json().attachment;
    const pdf = (await upload(PDF, { name: "Quote – März.pdf" })).json().attachment;
    const r = await app.inject({ method: "GET", url: `/api/attachments/${png.id}`, headers: { cookie } });
    expect(r.statusCode).toBe(200);
    expect(r.rawPayload.equals(PNG)).toBe(true);
    expect(r.headers).toMatchObject({
      "content-type": "image/png",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600",
      "content-security-policy": "default-src 'none'; img-src 'self'; sandbox",
    });
    expect(r.headers["content-disposition"]).toMatch(/^inline; filename="pic.png"/);
    const d = await app.inject({ method: "GET", url: `/api/attachments/${pdf.id}`, headers: { cookie } });
    expect(d.headers["content-disposition"]).toBe(`attachment; filename="Quote _ M_rz.pdf"; filename*=UTF-8''${encodeURIComponent("Quote – März.pdf")}`);
    expect((await app.inject({ method: "GET", url: `/api/attachments/${png.id}`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/attachments/${png.id}` })).statusCode).toBe(401);
  });

  it("can't use someone else's attachment; unused ones can be removed, used ones can't", async () => {
    const mine = (await upload(PDF)).json().attachment;
    const theirs = (await upload(PDF, { cookie: otherCookie })).json().attachment;
    const bad = await app.inject({
      method: "POST",
      url: "/api/followups",
      headers: { cookie, origin: "http://localhost:3000" },
      payload: { contactName: "X", email: "x@client.test", channels: ["email"], initialMessage: "Hi", intervalMinutes: 60, attachmentId: theirs.id },
    });
    expect(bad.statusCode).toBe(422);
    const tooLong = await app.inject({
      method: "POST",
      url: "/api/followups",
      headers: { cookie, origin: "http://localhost:3000" },
      payload: { contactName: "X", phone: "+919811000009", channels: ["whatsapp"], initialMessage: "a".repeat(1025), intervalMinutes: 60, attachmentId: mine.id },
    });
    expect(tooLong.statusCode).toBe(422);
    expect(JSON.stringify(tooLong.json())).toMatch(/1,024/);

    const ok = await app.inject({
      method: "POST",
      url: "/api/followups",
      headers: { cookie, origin: "http://localhost:3000" },
      payload: { contactName: "X", email: "x@client.test", channels: ["email"], initialMessage: "Hi", intervalMinutes: 60, attachmentId: mine.id },
    });
    expect(ok.statusCode).toBe(201);
    const del = (id: string, c = cookie) => app.inject({ method: "DELETE", url: `/api/attachments/${id}`, headers: { cookie: c, origin: "http://localhost:3000" } });
    expect((await del(mine.id)).statusCode).toBe(409);
    expect((await del(theirs.id)).statusCode).toBe(409); // not yours → same answer, no leak
    expect((await del(theirs.id, otherCookie)).statusCode).toBe(200);
    // The loop API returns the attachment's details for the thread.
    const detail = await app.inject({ method: "GET", url: `/api/followups/${ok.json().followup.id}`, headers: { cookie } });
    expect(detail.json().attachments).toEqual([expect.objectContaining({ id: mine.id, mime_type: "application/pdf" })]);
  });
});

describe("sending attachments", () => {
  it("WhatsApp inside the 24h window: uploads once, sends a document with the message as caption, reuses the media id", async () => {
    await whatsappLive();
    const att = (await upload(PDF, { name: "quote.pdf" })).json().attachment;
    const f = await createFollowup(user.id, parse({ contactName: "Win", phone: "+919811000001", channels: ["whatsapp"], initialMessage: "Here's the quote", intervalMinutes: 60, maxAttempts: 3, attachmentId: att.id }));
    await sql`update contacts set last_whatsapp_inbound_at = now() - interval '1 hour' where id = ${f.contact_id}`;
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("sent");

    expect(uploads).toHaveLength(1);
    expect(uploads[0].url).toMatch(/^\/v[\d.]+\/555000\/media$/);
    expect(uploads[0].contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(uploads[0].body).toContain('name="messaging_product"');
    expect(uploads[0].body).toContain('filename="quote.pdf"');
    expect(uploads[0].body).toContain("%PDF-1.4");
    expect(sends[0]).toMatchObject({ type: "document", document: { id: "media-1", filename: "quote.pdf", caption: "Here's the quote" } });
    const [m1] = await msgs(f.id);
    expect(m1).toMatchObject({ attachment_id: att.id, attachment_note: null, status: "sent" });

    // Follow-up #2 doesn't resend the file (already delivered on this channel).
    await makeDue(f.id);
    const p2 = await processFollowup(f.id);
    if (p2.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(p2.messageIds[0]);
    expect(sends[1]).toMatchObject({ type: "text" });
    expect((await msgs(f.id))[1].attachment_id).toBeNull();

    // Another loop with the same file reuses the cached media id (no second upload).
    const g = await createFollowup(user.id, parse({ contactName: "Win", phone: "+919811000001", channels: ["whatsapp"], initialMessage: "Quote again", intervalMinutes: 60, attachmentId: att.id }));
    const p3 = await processFollowup(g.id);
    if (p3.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(p3.messageIds[0]);
    expect(uploads).toHaveLength(1);
    expect(sends[2]).toMatchObject({ type: "document", document: { id: "media-1" } });
  });

  it("WhatsApp outside the window without a media template: sends the text, says the file wasn't attached, retries next time", async () => {
    await whatsappLive();
    const att = (await upload(PNG, { type: "image/png", name: "photo.png" })).json().attachment;
    const f = await createFollowup(user.id, parse({ contactName: "Cold", phone: "+919811000002", channels: ["whatsapp"], initialMessage: "Photo attached", intervalMinutes: 60, maxAttempts: 3, attachmentId: att.id }));
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("sent");
    expect(uploads).toHaveLength(0);
    expect(sends[0]).toMatchObject({ type: "template", template: { name: "follow_up" } });
    const [m1] = await msgs(f.id);
    expect(m1.attachment_id).toBeNull();
    expect(m1.attachment_note).toMatch(/"photo.png" wasn't attached: .*24-hour/);
    const [ev] = await sql<{ detail: { reason: string } }[]>`select detail from message_events where message_id = ${m1.id} and event = 'attachment_skipped'`;
    expect(ev.detail.reason).toMatch(/photo.png/);

    // The 24h window opens (the contact wrote to us) → the next follow-up carries the image.
    await sql`update followups set stop_on_reply = false where id = ${f.id}`;
    await sql`update contacts set last_whatsapp_inbound_at = now() where id = ${f.contact_id}`;
    await makeDue(f.id);
    const p2 = await processFollowup(f.id);
    if (p2.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(p2.messageIds[0]);
    expect(sends[1]).toMatchObject({ type: "image", image: { id: "media-1" } });
    expect((await msgs(f.id))[1]).toMatchObject({ attachment_id: att.id, attachment_note: null });
  });

  it("WhatsApp outside the window with a document template: the file goes in the template header", async () => {
    await whatsappLive({ mediaTemplateDocument: "follow_up_doc" });
    const att = (await upload(PDF, { name: "invoice.pdf" })).json().attachment;
    const f = await createFollowup(user.id, parse({ contactName: "Tpl", phone: "+919811000003", channels: ["whatsapp"], initialMessage: "Invoice #42", intervalMinutes: 60, attachmentId: att.id }));
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    await deliverMessage(p.messageIds[0]);
    expect(uploads).toHaveLength(1);
    expect(sends[0]).toMatchObject({
      type: "template",
      template: {
        name: "follow_up_doc",
        components: [
          { type: "header", parameters: [{ type: "document", document: { id: "media-1", filename: "invoice.pdf" } }] },
          { type: "body", parameters: [{ type: "text", text: "Invoice #42" }] },
        ],
      },
    });
    expect((await msgs(f.id))[0].attachment_id).toBe(att.id);
  });

  it("email: the file is attached to the first email (real SMTP via Mailpit); mock mode keeps it on the simulated message", async () => {
    await saveIntegration(user.id, "email", "live", { provider: "smtp", fromEmail: "me@pingloop.test", smtpHost: "127.0.0.1", smtpPort: MAILPIT_SMTP_PORT, smtpSecure: false }, {});
    const att = (await upload(PDF, { name: "proposal.pdf" })).json().attachment;
    const tag = `Proposal ${Date.now()}`;
    const f = await createFollowup(user.id, parse({ contactName: "Em", email: "em@client.test", channels: ["email"], subject: tag, initialMessage: "Proposal attached", intervalMinutes: 60, attachmentId: att.id }));
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("sent");
    let found: { ID: string } | undefined;
    for (let i = 0; i < 20 && !found; i++) {
      const s = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`subject:"${tag}"`)}`)).json()) as { messages: Array<{ ID: string }> };
      found = s.messages?.[0];
      if (!found) await new Promise((r) => setTimeout(r, 150));
    }
    expect(found).toBeTruthy();
    const full = (await (await fetch(`${MAILPIT}/api/v1/message/${found!.ID}`)).json()) as { Attachments: Array<{ FileName: string; ContentType: string; Size: number }> };
    expect(full.Attachments).toEqual([expect.objectContaining({ FileName: "proposal.pdf", ContentType: "application/pdf", Size: PDF.length })]);

    await sql`delete from integrations where user_id = ${user.id}`; // → mock
    const g = await createFollowup(user.id, parse({ contactName: "Mo", email: "mo@client.test", channels: ["email"], initialMessage: "Simulated with file", intervalMinutes: 60, attachmentId: att.id }));
    const q = await processFollowup(g.id);
    if (q.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(q.messageIds[0])).toBe("simulated");
    expect((await msgs(g.id))[0]).toMatchObject({ attachment_id: att.id, is_mock: true });
  });

  it("retention removes abandoned uploads after 24 hours but keeps files used by loops", async () => {
    const orphan = (await upload(PNG, { type: "image/png" })).json().attachment;
    const used = (await upload(PDF)).json().attachment;
    await createFollowup(user.id, parse({ contactName: "Keep", email: "keep@client.test", channels: ["email"], initialMessage: "Hi", intervalMinutes: 60, attachmentId: used.id }));
    await sql`update attachments set created_at = now() - interval '25 hours' where id in ${sql([orphan.id, used.id])}`;
    const r = await runRetention();
    expect(r.orphanAttachments).toBeGreaterThanOrEqual(1);
    expect(await sql`select 1 from attachments where id = ${orphan.id}`).toHaveLength(0);
    expect(await sql`select 1 from attachments where id = ${used.id}`).toHaveLength(1);
  });
});
