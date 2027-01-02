// IMAP reply polling (EM-04): read replies straight from the user's mailbox — no inbound
// webhook provider needed. Only mail that matches a PingLoop thread (Message-ID headers) or a
// known contact is recorded; everything else in the inbox is ignored and never stored.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { sql } from "../db";
import { vetOutboundHost } from "../net-guard";
import { getSecrets, type EmailConfigPublic, type EmailSecrets } from "./integrations";
import { extractPingloopIds } from "./email";
import { stripQuotedReply } from "./inbound-email";
import { recordInbound } from "../engine/inbound";
import { child } from "../logger";
import { accessTokenFromRefresh } from "../auth/oauth";

const log = child("imap");
const MAX_SOURCE_BYTES = 512 * 1024; // enough for headers + the reply text
const FIRST_POLL_LOOKBACK_DAYS = 3;

export interface ImapSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  /** XOAUTH2 (Gmail/Outlook connected via OAuth) instead of a password. */
  accessToken?: string;
}

export async function imapClient(s: ImapSettings): Promise<ImapFlow> {
  const vetted = await vetOutboundHost(s.host, s.port, "imap");
  return new ImapFlow({
    host: vetted.address,
    port: s.port,
    secure: s.secure,
    servername: s.host,
    auth: s.accessToken ? { user: s.user, accessToken: s.accessToken } : { user: s.user, pass: s.pass },
    tls: vetted.pinned ? { servername: s.host } : undefined,
    logger: false,
    emitLogs: false,
    socketTimeout: 60_000,
    connectionTimeout: 15_000,
  } as ConstructorParameters<typeof ImapFlow>[0]);
}

export async function verifyImap(s: ImapSettings): Promise<{ ok: true; messages: number } | { ok: false; error: string }> {
  let client: ImapFlow | null = null;
  try {
    client = await imapClient(s);
    await client.connect();
    const st = await client.status("INBOX", { messages: true });
    return { ok: true, messages: st ? (st.messages ?? 0) : 0 };
  } catch (e) {
    return { ok: false, error: (e as { responseText?: string; message: string }).responseText ?? (e as Error).message };
  } finally {
    await client?.logout().catch(() => {});
  }
}

/** Resolve IMAP settings from an email integration (password falls back to the SMTP one). */
export async function imapSettingsFor(integrationId: string, cfg: EmailConfigPublic & Record<string, unknown>): Promise<ImapSettings | null> {
  if (!cfg.imapEnabled || !cfg.imapHost) return null;
  const secrets = (await getSecrets<EmailSecrets>(integrationId)) ?? {};
  const user = String(cfg.imapUser || cfg.smtpUser || cfg.fromEmail || "");
  if (!user) return null;
  const base = { host: String(cfg.imapHost), port: Number(cfg.imapPort ?? 993), secure: cfg.imapSecure !== false, user };
  if (cfg.provider === "oauth" && cfg.oauthProvider && secrets.refreshToken) {
    return { ...base, pass: "", accessToken: await accessTokenFromRefresh(cfg.oauthProvider, secrets.refreshToken) };
  }
  return { ...base, pass: secrets.imapPassword ?? secrets.smtpPassword ?? "" };
}

interface PollResult {
  fetched: number;
  matched: number;
}

/** Poll one mailbox for new messages since the stored UID cursor. */
export async function pollMailbox(integrationId: string, userId: string, s: ImapSettings, ownAddresses: string[]): Promise<PollResult> {
  const [state] = await sql<{ uidvalidity: string | null; last_uid: string; last_polled_at: Date | null }[]>`
    select uidvalidity, last_uid, last_polled_at from imap_state where integration_id = ${integrationId}`;
  const client = await imapClient(s);
  await client.connect();
  let fetched = 0;
  let matched = 0;
  let maxUid = Number(state?.last_uid ?? 0);
  const lock = await client.getMailboxLock("INBOX");
  try {
    const mailbox = client.mailbox as { uidValidity: bigint; uidNext: number };
    const uidValidity = String(mailbox.uidValidity);
    const sameMailbox = state?.uidvalidity === uidValidity && Number(state.last_uid) > 0;
    // First poll (or the server reset UIDs): look back a few days instead of importing history.
    const criteria = sameMailbox
      ? { uid: `${Number(state!.last_uid) + 1}:*` }
      : { since: new Date(Date.now() - FIRST_POLL_LOOKBACK_DAYS * 86400_000) };
    const uids = ((await client.search(criteria, { uid: true })) || []).filter((u) => !sameMailbox || u > Number(state!.last_uid));
    for (const uid of uids.slice(0, 200)) {
      const msg = await client.fetchOne(String(uid), { uid: true, source: { start: 0, maxLength: MAX_SOURCE_BYTES } } as never, { uid: true });
      if (!msg || !msg.source) continue;
      fetched++;
      maxUid = Math.max(maxUid, uid);
      const parsed = await simpleParser(msg.source);
      const from = parsed.from?.value?.[0]?.address?.toLowerCase();
      if (!from || ownAddresses.includes(from)) continue; // skip our own sent copies
      const header = (name: string) => {
        const v = parsed.headers.get(name);
        return Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : "";
      };
      const replyToIds = [...new Set([...extractPingloopIds(header("in-reply-to")), ...extractPingloopIds(header("references"))])];
      const text = stripQuotedReply(parsed.text ?? "");
      const to = (Array.isArray(parsed.to) ? parsed.to : parsed.to ? [parsed.to] : []).flatMap((a) => a.value.map((v) => v.address?.toLowerCase())).filter(Boolean) as string[];
      const r = await recordInbound({
        channel: "email",
        userIds: [userId],
        fromAddress: from,
        toAddress: to[0] ?? null,
        subject: parsed.subject ?? null,
        body: text,
        provider: "smtp",
        providerMessageId: parsed.messageId ?? `imap-${integrationId}-${uidValidity}-${uid}`,
        replyToMessageIds: replyToIds,
        receivedAt: parsed.date ?? new Date(),
        senderName: parsed.from?.value?.[0]?.name || null,
      });
      if (r.matched && !r.duplicate) matched++;
    }
    await sql`
      insert into imap_state (integration_id, uidvalidity, last_uid, last_polled_at, last_error, processed_total)
      values (${integrationId}, ${uidValidity}, ${maxUid}, now(), null, ${matched})
      on conflict (integration_id) do update set uidvalidity = excluded.uidvalidity, last_uid = greatest(excluded.last_uid, case when imap_state.uidvalidity = excluded.uidvalidity then imap_state.last_uid else 0 end),
        last_polled_at = now(), last_error = null, lease_until = null, processed_total = imap_state.processed_total + ${matched}`;
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  return { fetched, matched };
}

/** Poll every live email integration with IMAP enabled (leased so parallel workers don't overlap). */
export async function pollAllMailboxes(): Promise<{ mailboxes: number; matched: number }> {
  const rows = await sql<{ id: string; user_id: string; config: EmailConfigPublic & Record<string, unknown> }[]>`
    select id, user_id, config from integrations
     where type = 'email' and mode = 'live' and (config ->> 'imapEnabled') = 'true' and coalesce(config ->> 'imapHost', '') <> ''`;
  let mailboxes = 0;
  let matched = 0;
  for (const r of rows) {
    await sql`insert into imap_state (integration_id) values (${r.id}) on conflict do nothing`;
    const [lease] = await sql`
      update imap_state set lease_until = now() + interval '5 minutes'
       where integration_id = ${r.id} and (lease_until is null or lease_until < now()) returning integration_id`;
    if (!lease) continue;
    try {
      const s = await imapSettingsFor(r.id, r.config);
      if (!s) throw new Error("IMAP is enabled but the host or login is missing");
      const own = [r.config.fromEmail, r.config.replyTo, s.user].filter(Boolean).map((x) => String(x).toLowerCase());
      const res = await pollMailbox(r.id, r.user_id, s, own);
      mailboxes++;
      matched += res.matched;
      if (res.matched) log.info({ integrationId: r.id, ...res }, "imap replies recorded");
    } catch (e) {
      const msg = ((e as { responseText?: string }).responseText ?? (e as Error).message).slice(0, 500);
      await sql`update imap_state set last_error = ${msg}, last_polled_at = now(), lease_until = null where integration_id = ${r.id}`;
      log.warn({ integrationId: r.id, err: msg }, "imap poll failed");
    }
  }
  return { mailboxes, matched };
}
