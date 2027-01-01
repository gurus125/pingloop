import { extractPingloopIds } from "./email";

export interface NormalizedInboundEmail {
  from: string;
  fromName: string | null;
  to: string[];
  subject: string | null;
  text: string;
  messageId: string | null;
  replyToIds: string[];
}

export function parseAddress(v: string | null | undefined): { email: string; name: string | null } | null {
  if (!v) return null;
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { email: m[2].trim().toLowerCase(), name: m[1].trim() || null };
  const e = v.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+$/.test(e) ? { email: e, name: null } : null;
}

function splitAddresses(v: unknown): string[] {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : String(v).split(",");
  return arr
    .map((x) => (typeof x === "object" && x && "email" in x ? String((x as { email: string }).email) : String(x)))
    .map((x) => parseAddress(x)?.email)
    .filter((x): x is string => !!x);
}

function headerLookup(headers: unknown, name: string): string | null {
  if (!headers) return null;
  const n = name.toLowerCase();
  if (Array.isArray(headers)) {
    for (const h of headers) {
      if (Array.isArray(h) && String(h[0]).toLowerCase() === n) return String(h[1]);
      if (h && typeof h === "object") {
        const o = h as Record<string, unknown>;
        const key = String(o.Name ?? o.name ?? "").toLowerCase();
        if (key === n) return String(o.Value ?? o.value ?? "");
      }
    }
    return null;
  }
  if (typeof headers === "string") {
    const m = headers.match(new RegExp(`^${name}:\\s*(.+(?:\\r?\\n[ \\t].+)*)`, "im"));
    return m ? m[1].replace(/\r?\n[ \t]+/g, " ").trim() : null;
  }
  if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) if (k.toLowerCase() === n) return String(v);
  }
  return null;
}

/** Remove quoted history so the thread shows only the new reply. */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^On .+wrote:\s*$/i.test(line.trim()) || /^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break;
    if (/^From:\s.+/i.test(line.trim()) && out.length > 0) break;
    if (line.trim().startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim() || text.trim();
}

/**
 * Normalise inbound email webhooks from common providers into one shape:
 * generic JSON, Postmark (JSON), Mailgun (form), SendGrid Inbound Parse (form),
 * and Resend `email.received` events that include the body.
 */
export function normalizeInboundEmail(input: Record<string, unknown>): NormalizedInboundEmail | null {
  let d = input;
  if (d.type === "email.received" && d.data && typeof d.data === "object") d = d.data as Record<string, unknown>;

  const fromRaw = (d.From ?? d.from ?? d.sender ?? (d.envelope as Record<string, unknown> | undefined)?.from) as unknown;
  const fromStr = typeof fromRaw === "object" && fromRaw && "email" in fromRaw ? String((fromRaw as { email: string }).email) : String(fromRaw ?? "");
  const from = parseAddress(fromStr);
  if (!from) return null;

  const headers = d.Headers ?? d.headers ?? d["message-headers"];
  const text = String(d.TextBody ?? d.text ?? d["body-plain"] ?? d["stripped-text"] ?? d.plain ?? d.body ?? "");
  const subject = (d.Subject ?? d.subject ?? null) as string | null;
  const messageId = String(d.MessageID ?? d.messageId ?? d["Message-Id"] ?? d.message_id ?? headerLookup(headers, "Message-ID") ?? "") || null;
  const inReplyTo = String(d.inReplyTo ?? d["In-Reply-To"] ?? d.in_reply_to ?? headerLookup(headers, "In-Reply-To") ?? "");
  const references = String(d.references ?? d.References ?? headerLookup(headers, "References") ?? "");

  return {
    from: from.email,
    fromName: from.name ?? (String(d.FromName ?? "") || null),
    to: splitAddresses(d.To ?? d.to ?? d.recipient ?? (d.envelope as Record<string, unknown> | undefined)?.to),
    subject,
    text: stripQuotedReply(text),
    messageId,
    replyToIds: [...new Set([...extractPingloopIds(inReplyTo), ...extractPingloopIds(references)])],
  };
}
