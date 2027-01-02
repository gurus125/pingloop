import { sniffMime, safeFilename } from "@server/data/attachments";
import { describe, it, expect } from "vitest";
import { decideTick, nextRunAfterAttempt, projectSchedule, bodyForAttempt, retryDelayMs, humanInterval } from "@shared/schedule";
import { normalizePhone } from "@server/phone";
import { normalizeInboundEmail, stripQuotedReply, parseAddress } from "@server/channels/inbound-email";
import { extractPingloopIds, verifySvixSignature } from "@server/channels/email";
import { buildWhatsAppPayload, parseWhatsAppWebhook, verifyMetaSignature, planWhatsAppMedia } from "@server/channels/whatsapp";
import { createFollowupSchema } from "@server/validation";
import { defaultSubject } from "@server/engine/core";
import { createHmac } from "node:crypto";

const now = new Date("2027-01-01T10:00:00Z");
const base = { status: "active", attemptsMade: 0, maxAttempts: 3, intervalMinutes: 60, deadline: null as Date | null };

describe("decideTick", () => {
  it("sends the initial message first", () => expect(decideTick(base, now)).toEqual({ type: "send", attemptNo: 1, kind: "initial" }));
  it("sends follow-ups after that", () => expect(decideTick({ ...base, attemptsMade: 1 }, now)).toEqual({ type: "send", attemptNo: 2, kind: "followup" }));
  it("expires at max attempts", () => expect(decideTick({ ...base, attemptsMade: 3 }, now)).toEqual({ type: "expire", reason: "max_attempts" }));
  it("deadline wins over remaining attempts", () =>
    expect(decideTick({ ...base, deadline: new Date(now.getTime() - 1) }, now)).toEqual({ type: "expire", reason: "deadline" }));
  it("exactly at the deadline nothing is sent", () => expect(decideTick({ ...base, deadline: now }, now).type).toBe("expire"));
  it("skips non-active loops", () => expect(decideTick({ ...base, status: "paused" }, now).type).toBe("skip"));
});

describe("nextRunAfterAttempt / projectSchedule", () => {
  it("adds the interval", () => expect(nextRunAfterAttempt(base, 1, now).toISOString()).toBe("2027-01-01T11:00:00.000Z"));
  it("clamps to the deadline", () => {
    const deadline = new Date("2027-01-01T10:30:00Z");
    expect(nextRunAfterAttempt({ ...base, deadline }, 1, now).getTime()).toBe(deadline.getTime());
  });
  it("projects only attempts before the deadline", () => {
    const deadline = new Date("2027-01-01T12:30:00Z");
    const s = projectSchedule({ ...base, maxAttempts: 10, deadline }, now);
    expect(s.map((d) => d.toISOString().slice(11, 16))).toEqual(["10:00", "11:00", "12:00"]);
  });
  it("projects remaining attempts only", () => expect(projectSchedule({ ...base, attemptsMade: 2 }, now)).toHaveLength(1));
});

describe("misc rules", () => {
  it("uses the follow-up text after the first attempt", () => {
    expect(bodyForAttempt("A", "B", 1)).toBe("A");
    expect(bodyForAttempt("A", "B", 2)).toBe("B");
    expect(bodyForAttempt("A", null, 3)).toBe("A");
  });
  it("backs off exponentially with a cap", () => {
    expect(retryDelayMs(0)).toBe(30_000);
    expect(retryDelayMs(1)).toBe(60_000);
    expect(retryDelayMs(20)).toBe(15 * 60_000);
  });
  it("describes intervals", () => {
    expect(humanInterval(1440)).toBe("every day");
    expect(humanInterval(10080 * 2)).toBe("every 2 weeks");
    expect(humanInterval(90)).toBe("every 90 minutes");
  });
  it("derives a default subject", () => {
    expect(defaultSubject("Hi Rahul, quick one. Could you sign?")).toBe("Hi Rahul, quick one.");
    expect(defaultSubject("x".repeat(100)).length).toBe(58);
  });
});

describe("phone normalisation", () => {
  it.each([
    ["+91 98765 43210", "+919876543210"],
    ["0044 7700 900123", "+447700900123"],
    ["+1 (415) 555-0100", "+14155550100"],
  ])("%s → %s", (i, o) => expect(normalizePhone(i)).toBe(o));
  it.each(["9876543210", "+0123456", "+12", "abc"])("rejects %s", (i) => expect(normalizePhone(i)).toBeNull());
});

describe("validation", () => {
  const ok = { contactName: "A", phone: "+919876543210", channels: ["whatsapp"], initialMessage: "hi", intervalMinutes: 60 };
  it("accepts a minimal follow-up", () => expect(createFollowupSchema.safeParse(ok).success).toBe(true));
  it("requires a phone for WhatsApp", () => expect(createFollowupSchema.safeParse({ ...ok, phone: null }).success).toBe(false));
  it("requires an email for email", () => expect(createFollowupSchema.safeParse({ ...ok, channels: ["email"] }).success).toBe(false));
  it("rejects a deadline before the start", () =>
    expect(createFollowupSchema.safeParse({ ...ok, deadline: new Date(Date.now() - 60_000).toISOString() }).success).toBe(false));
});

describe("attachments", () => {
  it("identifies files by their bytes, not their name", () => {
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffMime(Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffMime(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffMime(Buffer.from("GIF89a"))).toBeNull();
  });
  it("cleans file names and fixes the extension", () => {
    expect(safeFilename("../../etc/passwd", "application/pdf")).toBe("passwd.pdf");
    expect(safeFilename("C:\\Users\\me\\Invoice March.PDF", "application/pdf")).toBe("Invoice March.pdf");
    expect(safeFilename("evil.html", "image/png")).toBe("evil.png");
    expect(safeFilename('quo"te<>.jpg', "image/jpeg")).toBe("quote.jpg");
    expect(safeFilename("", "image/jpeg")).toBe("image.jpg");
    expect(safeFilename(undefined, "application/pdf")).toBe("document.pdf");
  });
});

describe("WhatsApp helpers", () => {
  it("builds a text payload without '+'", () => {
    expect(buildWhatsAppPayload({ phoneNumberId: "1", accessToken: "t" }, { to: "+919876543210", body: "hi" })).toMatchObject({ to: "919876543210", type: "text", text: { body: "hi" } });
  });
  it("maps template variables to first name + message when configured", () => {
    const p = buildWhatsAppPayload(
      { phoneNumberId: "1", accessToken: "t", useTemplate: true, templateName: "fu", templateLanguage: "en", templateParams: "name_message" },
      { to: "+919876543210", body: "Invoice due", contactFirstName: "Asha" },
    ) as unknown as { template: { components: Array<{ parameters: Array<{ text: string }> }> } };
    expect(p.template.components[0].parameters.map((x) => x.text)).toEqual(["Asha", "Invoice due"]);
  });
  it("builds media payloads: caption inside the window, media-header template outside it", () => {
    const creds = { phoneNumberId: "1", accessToken: "t", templateName: "fu", templateLanguage: "en", mediaTemplateDocument: "fu_doc" };
    const doc = { kind: "document" as const, id: "m1", filename: "quote.pdf" };
    expect(buildWhatsAppPayload(creds, { to: "+919876543210", body: "Your quote", media: doc })).toMatchObject({
      type: "document",
      document: { id: "m1", filename: "quote.pdf", caption: "Your quote" },
    });
    expect(buildWhatsAppPayload(creds, { to: "+919876543210", body: "Photo", media: { kind: "image", id: "m2", filename: "a.jpg" } })).toMatchObject({
      type: "image",
      image: { id: "m2", caption: "Photo" },
    });
    const t = buildWhatsAppPayload(creds, { to: "+919876543210", body: "Your quote", media: doc, forceTemplate: true }) as unknown as {
      template: { name: string; components: Array<{ type: string; parameters: Array<Record<string, unknown>> }> };
    };
    expect(t.template.name).toBe("fu_doc");
    expect(t.template.components[0]).toEqual({ type: "header", parameters: [{ type: "document", document: { id: "m1", filename: "quote.pdf" } }] });
    expect(t.template.components[1]).toMatchObject({ type: "body", parameters: [{ type: "text", text: "Your quote" }] });
  });
  it("plans WhatsApp media honestly", () => {
    const creds = { phoneNumberId: "1", accessToken: "t", templateName: "fu", mediaTemplateImage: "fu_img" };
    expect(planWhatsAppMedia(creds, { template: false, kind: "document", bodyLength: 20 })).toEqual({ send: true });
    expect(planWhatsAppMedia(creds, { template: true, kind: "image", bodyLength: 20 })).toEqual({ send: true });
    expect(planWhatsAppMedia(creds, { template: true, kind: "document", bodyLength: 20 })).toMatchObject({ send: false, reason: expect.stringMatching(/24-hour/) });
    expect(planWhatsAppMedia(creds, { template: false, kind: "image", bodyLength: 1025 })).toMatchObject({ send: false, reason: expect.stringMatching(/1024/) });
  });
  it("verifies X-Hub-Signature-256", () => {
    const body = '{"a":1}';
    const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
    expect(verifyMetaSignature(body, sig, "s3cret")).toBe(true);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, null, "s3cret")).toBe(false);
  });
  it("parses non-text inbound messages into readable text", () => {
    const r = parseWhatsAppWebhook({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "9" }, messages: [{ from: "1555", id: "w1", timestamp: "1", type: "image" }] } }] }],
    });
    expect(r.messages[0]).toMatchObject({ from: "+1555", text: "[Photo]", phoneNumberId: "9" });
    const withCaption = parseWhatsAppWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "9" },
                messages: [
                  { from: "1555", id: "w2", timestamp: "1", type: "document", document: { filename: "signed.pdf", caption: "Here you go" } },
                  { from: "1555", id: "w3", timestamp: "1", type: "location" },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(withCaption.messages.map((m) => m.text)).toEqual(["[Document: signed.pdf] Here you go", "[location message]"]);
  });
});

describe("email helpers", () => {
  it("extracts PingLoop ids from References", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(extractPingloopIds(`<abc@x> <pl-${id}@mail.test>`)).toEqual([id]);
  });
  it("strips quoted replies", () => {
    expect(stripQuotedReply("Yes!\n\nOn Tue, Bob wrote:\n> old")).toBe("Yes!");
    expect(stripQuotedReply("Fine\n> quoted\nthanks")).toBe("Fine\nthanks");
  });
  it("parses address formats", () => {
    expect(parseAddress('"Ann B" <Ann@X.com>')).toEqual({ email: "ann@x.com", name: "Ann B" });
    expect(parseAddress("bob@y.com")).toEqual({ email: "bob@y.com", name: null });
  });
  it("normalises Mailgun-style form payloads", () => {
    const n = normalizeInboundEmail({ sender: "c@d.com", recipient: "me@x.com", subject: "Re: hi", "body-plain": "ok", "In-Reply-To": "<pl-123e4567-e89b-12d3-a456-426614174000@x.com>" });
    expect(n).toMatchObject({ from: "c@d.com", to: ["me@x.com"], text: "ok", replyToIds: ["123e4567-e89b-12d3-a456-426614174000"] });
  });
  it("rejects stale Svix timestamps", () => {
    const secret = "whsec_" + Buffer.from("k").toString("base64");
    const ts = String(Math.floor(Date.now() / 1000) - 3600);
    const sig = createHmac("sha256", Buffer.from("k")).update(`i.${ts}.b`).digest("base64");
    expect(verifySvixSignature("b", { id: "i", timestamp: ts, signature: `v1,${sig}` }, secret)).toBe(false);
  });
});
