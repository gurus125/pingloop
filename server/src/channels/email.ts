// Email sending via SMTP (nodemailer, works with Gmail/Outlook/SES/Postmark/Mailgun SMTP)
// or the Resend HTTP API. Message-IDs embed our message UUID so replies can be
// matched from the In-Reply-To / References headers.
import nodemailer from "nodemailer";
import { SendError, type SendResult } from "./types";
import { hmacSha256Hex, safeEqual } from "../crypto";
import { createHmac } from "node:crypto";
import { vetOutboundHost, UnsafeHostError } from "../net-guard";
import { accessTokenFromRefresh, type OAuthProvider } from "../auth/oauth";

export interface EmailConfig {
  provider: "smtp" | "resend" | "oauth";
  /** provider = "oauth": Gmail / Outlook via SMTP XOAUTH2 with a refresh token. */
  oauthProvider?: OAuthProvider;
  refreshToken?: string;
  fromName?: string;
  fromEmail: string;
  replyTo?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPassword?: string;
  resendApiKey?: string;
}

export interface EmailSendInput {
  messageId: string; // our UUID
  to: string;
  toName?: string;
  subject: string;
  text: string;
  inReplyTo?: string | null; // previous Message-ID in the thread
  signature?: string | null;
  unsubscribe?: { pageUrl: string; oneClickUrl: string } | null;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

/** Message body + optional signature + unsubscribe footer (text and HTML). */
export function composeEmailBody(input: Pick<EmailSendInput, "text" | "signature" | "unsubscribe">): { text: string; html: string } {
  let text = input.text;
  if (input.signature?.trim()) text += `\n\n--\n${input.signature.trim()}`;
  let html = htmlFromText(text);
  if (input.unsubscribe) {
    text += `\n\n—\nDon't want these follow-ups? Unsubscribe: ${input.unsubscribe.pageUrl}`;
    html += `<p style="margin-top:24px;font-size:12px;color:#8a9490;font-family:sans-serif">Don't want these follow-ups? <a href="${input.unsubscribe.pageUrl.replace(/"/g, "&quot;")}" style="color:#8a9490">Unsubscribe</a></p>`;
  }
  return { text, html };
}

export function messageIdHeader(messageId: string, fromEmail: string): string {
  const domain = fromEmail.split("@")[1] || "pingloop.app";
  return `<pl-${messageId}@${domain}>`;
}

/** Extracts our UUID from a Message-ID like <pl-UUID@domain>. */
export function extractPingloopIds(headerValue: string | null | undefined): string[] {
  if (!headerValue) return [];
  const ids: string[] = [];
  const re = /<?pl-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@[^>\s]+>?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(headerValue))) ids.push(m[1].toLowerCase());
  return ids;
}

function fromHeader(cfg: EmailConfig): string {
  const name = (cfg.fromName ?? "").replace(/["\r\n]/g, "");
  return name ? `"${name}" <${cfg.fromEmail}>` : cfg.fromEmail;
}

function htmlFromText(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#111">${esc
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("")}</div>`;
}

const transports = new Map<string, ReturnType<typeof nodemailer.createTransport>>();

async function smtpTransport(cfg: EmailConfig) {
  const port = cfg.smtpPort ?? 587;
  // SSRF guard: refuse private/internal targets in production and pin the vetted IP.
  const vetted = await vetOutboundHost(cfg.smtpHost ?? "", port);
  if (cfg.provider === "oauth") {
    // Short-lived access token from the stored refresh token; not cached with the transport.
    if (!cfg.oauthProvider || !cfg.refreshToken) throw new SendError("Reconnect your mailbox: the OAuth connection is missing", false, "config");
    let accessToken: string;
    try {
      accessToken = await accessTokenFromRefresh(cfg.oauthProvider, cfg.refreshToken);
    } catch (e) {
      throw new SendError((e as Error).message, false, "oauth");
    }
    return nodemailer.createTransport({
      host: vetted.address,
      ...(vetted.pinned ? { tls: { servername: cfg.smtpHost } } : {}),
      port,
      secure: cfg.smtpSecure ?? port === 465,
      auth: { type: "OAuth2", user: cfg.smtpUser || cfg.fromEmail, accessToken },
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
  }
  const key = `${cfg.smtpHost}:${vetted.address}:${port}:${cfg.smtpUser}:${cfg.smtpSecure}`;
  let t = transports.get(key);
  if (!t) {
    t = nodemailer.createTransport({
      host: vetted.address,
      ...(vetted.pinned ? { tls: { servername: cfg.smtpHost } } : {}),
      port,
      secure: cfg.smtpSecure ?? port === 465,
      auth: cfg.smtpUser ? { user: cfg.smtpUser, pass: cfg.smtpPassword ?? "" } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
    transports.set(key, t);
  }
  return t;
}

export async function sendEmail(cfg: EmailConfig, input: EmailSendInput, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  if (!cfg.fromEmail) throw new SendError("Email is not connected: no From address configured", false, "config");
  const mid = messageIdHeader(input.messageId, cfg.fromEmail);
  const headers: Record<string, string> = { "X-PingLoop-Message-Id": input.messageId };
  if (input.unsubscribe) {
    headers["List-Unsubscribe"] = `<${input.unsubscribe.oneClickUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  const body = composeEmailBody(input);
  if (input.inReplyTo) {
    headers["In-Reply-To"] = input.inReplyTo;
    headers["References"] = input.inReplyTo;
  }
  const to = input.toName ? `"${input.toName.replace(/["\r\n]/g, "")}" <${input.to}>` : input.to;

  if (cfg.provider === "resend") {
    if (!cfg.resendApiKey) throw new SendError("Resend API key is missing", false, "config");
    let res: Response;
    try {
      res = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.resendApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `pingloop-${input.messageId}`,
        },
        body: JSON.stringify({
          from: fromHeader(cfg),
          to: [to],
          subject: input.subject,
          text: body.text,
          html: body.html,
          reply_to: cfg.replyTo || undefined,
          headers: { ...headers, "Message-ID": mid },
          ...(input.attachments?.length
            ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content.toString("base64"), content_type: a.contentType })) }
            : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new SendError(`Network error contacting Resend: ${(e as Error).message}`, true, "network");
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
    if (!res.ok) {
      throw new SendError(json.message ?? `Resend HTTP ${res.status}`, res.status >= 500 || res.status === 429, json.name ?? String(res.status));
    }
    if (!json.id) throw new SendError("Resend returned no id", false, "no_id");
    return { providerMessageId: json.id, provider: "resend", status: "sent" };
  }

  if (!cfg.smtpHost) throw new SendError("SMTP host is not configured", false, "config");
  try {
    const info = await (await smtpTransport(cfg)).sendMail({
      from: fromHeader(cfg),
      to,
      replyTo: cfg.replyTo || undefined,
      subject: input.subject,
      text: body.text,
      html: body.html,
      messageId: mid,
      headers,
      attachments: input.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
    });
    if (info.rejected && info.rejected.length > 0) {
      throw new SendError(`Recipient rejected by SMTP server: ${info.rejected.join(", ")}`, false, "rejected");
    }
    // "accepted by the SMTP server" — we never claim delivery without a delivery event.
    return { providerMessageId: mid, provider: "smtp", status: "sent" };
  } catch (e) {
    if (e instanceof SendError) throw e;
    if (e instanceof UnsafeHostError) throw new SendError(e.message, false, "unsafe_host");
    const err = e as { code?: string; responseCode?: number; message: string };
    const transient =
      (err.responseCode !== undefined && err.responseCode >= 400 && err.responseCode < 500) ||
      ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED"].includes(err.code ?? "");
    throw new SendError(`SMTP: ${err.message}`, transient, err.code ?? String(err.responseCode ?? "smtp"));
  }
}

export async function verifyEmailConfig(cfg: EmailConfig): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (cfg.provider === "resend") {
      if (!cfg.resendApiKey) return { ok: false, error: "Resend API key is missing" };
      const res = await fetch("https://api.resend.com/domains", {
        headers: { Authorization: `Bearer ${cfg.resendApiKey}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 401 || res.status === 403) {
        // Sending-only keys cannot list domains; treat as valid key but unverifiable.
        const j = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
        if (j.name === "restricted_api_key") return { ok: true };
        return { ok: false, error: j.message ?? "Resend rejected the API key" };
      }
      return res.ok ? { ok: true } : { ok: false, error: `Resend HTTP ${res.status}` };
    }
    if (!cfg.smtpHost) return { ok: false, error: "SMTP host is not configured" };
    await (await smtpTransport(cfg)).verify();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Verify a Svix-style signature (used by Resend webhooks).
 * signed content = `${svix-id}.${svix-timestamp}.${body}`, HMAC-SHA256 with base64 secret after "whsec_".
 */
export function verifySvixSignature(
  rawBody: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string,
  toleranceSeconds = 300,
): boolean {
  if (!headers.id || !headers.timestamp || !headers.signature) return false;
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSeconds) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${headers.id}.${headers.timestamp}.${rawBody}`).digest("base64");
  return headers.signature
    .split(" ")
    .map((p) => p.split(",")[1])
    .filter(Boolean)
    .some((sig) => safeEqual(sig, expected));
}

export { hmacSha256Hex };
