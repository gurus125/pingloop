import { describe, it, expect, beforeAll, afterAll } from "vitest";
import nodemailer from "nodemailer";
import { sql, closeSql } from "@server/db";
import { createFollowup } from "@server/data/followups";
import { createFollowupSchema } from "@server/validation";
import { processFollowup, deliverMessage } from "@server/engine/core";
import { saveIntegration } from "@server/channels/integrations";
import { pollAllMailboxes, verifyImap } from "@server/channels/imap";
import type { Followup, Message } from "@shared/types";
import { createTestUser, deleteTestUser } from "../helpers";

// GreenMail (docker-compose.dev.yml): SMTP 3025, IMAP 3143, any login accepted.
const HOST = "127.0.0.1";
const SMTP_PORT = Number(process.env.GREENMAIL_SMTP_PORT ?? 3025);
const IMAP_PORT = Number(process.env.GREENMAIL_IMAP_PORT ?? 3143);
const stamp = Date.now();
const MAILBOX = `me-${stamp}@pingloop.test`;
const CONTACT = `zed-${stamp}@client.test`;

let user: { id: string };
let integrationId = "";
const transport = nodemailer.createTransport({ host: HOST, port: SMTP_PORT, secure: false, ignoreTLS: true });

beforeAll(async () => {
  user = await createTestUser();
  const integ = await saveIntegration(
    user.id,
    "email",
    "live",
    { provider: "smtp", fromEmail: MAILBOX, smtpHost: HOST, smtpPort: SMTP_PORT, smtpUser: MAILBOX, imapEnabled: true, imapHost: HOST, imapPort: IMAP_PORT, imapSecure: false, imapUser: MAILBOX },
    { smtpPassword: "anything" },
  );
  integrationId = integ.id;
});
afterAll(async () => {
  await deleteTestUser(user.id);
  transport.close();
  await closeSql();
});

describe("IMAP reply polling (EM-04)", () => {
  it("connects to the mailbox", async () => {
    const r = await verifyImap({ host: HOST, port: IMAP_PORT, secure: false, user: MAILBOX, pass: "anything" });
    expect(r.ok).toBe(true);
  });

  it("finds the contact's reply in the inbox, completes the loop, ignores unrelated mail, and never double-counts", async () => {
    const f = await createFollowup(
      user.id,
      createFollowupSchema.parse({ contactName: "Zed", email: CONTACT, channels: ["email"], subject: "Signed contract", initialMessage: "Hi Zed, could you send the signed contract?", intervalMinutes: 60 }),
    );
    const p = await processFollowup(f.id);
    if (p.outcome !== "sent") throw new Error("expected sent");
    expect(await deliverMessage(p.messageIds[0])).toBe("sent");
    const [out] = await sql<Message[]>`select * from messages where id = ${p.messageIds[0]}`;
    const ourMessageId = out.provider_message_id!; // <pl-…@pingloop.test>

    // The contact replies in-thread (quoted history included), plus some unrelated mail arrives.
    await transport.sendMail({
      from: `Zed <${CONTACT}>`,
      to: MAILBOX,
      subject: "Re: Signed contract",
      text: `Attached, signed!\n\nOn Tue, PingLoop wrote:\n> Hi Zed, could you send the signed contract?`,
      inReplyTo: ourMessageId,
      references: [ourMessageId],
    });
    await transport.sendMail({ from: "promo@random.test", to: MAILBOX, subject: "50% off everything", text: "Buy now" });
    await new Promise((r) => setTimeout(r, 500));

    const first = await pollAllMailboxes();
    expect(first.mailboxes).toBeGreaterThanOrEqual(1);
    expect(first.matched).toBe(1);

    const [loop] = await sql<Followup[]>`select * from followups where id = ${f.id}`;
    expect(loop).toMatchObject({ status: "completed", status_reason: "replied" });
    const inbound = await sql<Message[]>`select * from messages where user_id = ${user.id} and direction = 'inbound'`;
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ followup_id: f.id, body: "Attached, signed!", from_address: CONTACT, is_mock: false });
    // Unrelated mail is never stored.
    expect(await sql`select 1 from messages where user_id = ${user.id} and from_address = 'promo@random.test'`).toHaveLength(0);

    // Cursor advanced: a second poll records nothing new.
    const second = await pollAllMailboxes();
    expect(second.matched).toBe(0);
    expect(await sql`select 1 from messages where user_id = ${user.id} and direction = 'inbound'`).toHaveLength(1);
    const [state] = await sql<{ last_uid: string; last_error: string | null; processed_total: number }[]>`select last_uid, last_error, processed_total from imap_state where integration_id = ${integrationId}`;
    expect(Number(state.last_uid)).toBeGreaterThanOrEqual(2);
    expect(state).toMatchObject({ last_error: null, processed_total: 1 });
  });

  it("records a connection failure on the mailbox instead of crashing", async () => {
    await saveIntegration(
      user.id,
      "email",
      "live",
      { provider: "smtp", fromEmail: MAILBOX, smtpHost: HOST, smtpPort: SMTP_PORT, imapEnabled: true, imapHost: HOST, imapPort: 1, imapSecure: false, imapUser: MAILBOX },
      {},
    );
    await sql`update imap_state set lease_until = null where integration_id = ${integrationId}`;
    await pollAllMailboxes();
    const [state] = await sql<{ last_error: string | null }[]>`select last_error from imap_state where integration_id = ${integrationId}`;
    expect(state.last_error).toBeTruthy();
  });
});
