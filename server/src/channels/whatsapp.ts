// Official Meta WhatsApp Business Cloud API client.
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages
import { env } from "../env";
import { toWhatsAppRecipient } from "../phone";
import { hmacSha256Hex, safeEqual } from "../crypto";
import { SendError, type SendResult } from "./types";

export interface WhatsAppCredentials {
  phoneNumberId: string;
  accessToken: string;
  businessAccountId?: string;
  useTemplate?: boolean;
  templateName?: string;
  templateLanguage?: string;
  templateHasBodyParam?: boolean;
  /** "message": {{1}} = message (default). "name_message": {{1}} = contact first name, {{2}} = message. */
  templateParams?: "message" | "name_message";
}

export interface WhatsAppSendInput {
  to: string; // E.164 with "+"
  body: string;
  /** Force a template send even if the integration prefers free-form text. */
  forceTemplate?: boolean;
  /** Used by templates with a name variable. */
  contactFirstName?: string;
}

// Error codes that are worth retrying. Everything else is treated as permanent.
// https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
const TRANSIENT_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);
const HINTS: Record<number, string> = {
  131047:
    "More than 24 hours have passed since the recipient last replied. Enable template messages in Settings → Integrations to reach them.",
  131026: "Message undeliverable: the number may not be on WhatsApp or has not accepted the latest terms.",
  131030: "Recipient is not in the allowed list of your test number. Add it in the Meta developer dashboard.",
  190: "Access token is invalid or expired. Generate a new (ideally permanent, System User) token.",
  132001: "Template does not exist or is not approved for this language.",
  132000: "Template parameter count does not match the approved template.",
  100: "Invalid parameter — check the phone number ID and the recipient number.",
};

export function buildWhatsAppPayload(creds: WhatsAppCredentials, input: WhatsAppSendInput) {
  const to = toWhatsAppRecipient(input.to);
  const template = input.forceTemplate || creds.useTemplate;
  if (template) {
    if (!creds.templateName) throw new SendError("Template mode is on but no template name is configured", false, "config");
    return {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "template",
      template: {
        name: creds.templateName,
        language: { code: creds.templateLanguage || "en" },
        ...(creds.templateHasBodyParam !== false
          ? {
              components: [
                {
                  type: "body",
                  parameters:
                    creds.templateParams === "name_message"
                      ? [
                          { type: "text", text: (input.contactFirstName || "there").slice(0, 60) },
                          { type: "text", text: input.body.slice(0, 1024) },
                        ]
                      : [{ type: "text", text: input.body.slice(0, 1024) }],
                },
              ],
            }
          : {}),
      },
    };
  }
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: { preview_url: false, body: input.body },
  };
}

export async function sendWhatsApp(
  creds: WhatsAppCredentials,
  input: WhatsAppSendInput,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  if (!creds.phoneNumberId || !creds.accessToken) {
    throw new SendError("WhatsApp is not connected: phone number ID or access token missing", false, "config");
  }
  const url = `${env.waGraphBase}/${env.waApiVersion}/${encodeURIComponent(creds.phoneNumberId)}/messages`;
  const payload = buildWhatsAppPayload(creds, input);

  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new SendError(`Network error contacting WhatsApp: ${(e as Error).message}`, true, "network");
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON body */
  }

  if (!res.ok) {
    const err = (json.error ?? {}) as { code?: number; message?: string; error_data?: { details?: string } };
    const code = err.code ?? res.status;
    const transient = res.status >= 500 || res.status === 429 || TRANSIENT_CODES.has(code);
    const hint = HINTS[code];
    const detail = err.error_data?.details;
    throw new SendError(
      [err.message ?? `HTTP ${res.status}`, detail, hint].filter(Boolean).join(" — "),
      transient,
      String(code),
    );
  }

  const messages = json.messages as Array<{ id: string; message_status?: string }> | undefined;
  const id = messages?.[0]?.id;
  if (!id) throw new SendError("WhatsApp accepted the request but returned no message id", false, "no_id");
  // "accepted" by the Cloud API == our "sent". Delivered/read only arrive via webhook.
  return { providerMessageId: id, provider: "whatsapp_cloud", status: "sent" };
}

export interface WaTemplate {
  name: string;
  language: string;
  status: string;
  category: string;
  bodyText: string;
  bodyParams: number;
}

/** List message templates of the WhatsApp Business Account (needs the WABA ID). */
export async function listWhatsAppTemplates(
  creds: Pick<WhatsAppCredentials, "accessToken" | "businessAccountId">,
  fetchImpl: typeof fetch = fetch,
): Promise<WaTemplate[]> {
  if (!creds.businessAccountId) throw new SendError("Add your WhatsApp Business Account ID to load templates", false, "config");
  const out: WaTemplate[] = [];
  let url: string | null =
    `${env.waGraphBase}/${env.waApiVersion}/${encodeURIComponent(creds.businessAccountId)}/message_templates?fields=name,language,status,category,components&limit=100`;
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await fetchImpl(url, { headers: { Authorization: `Bearer ${creds.accessToken}` }, signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => ({}))) as {
      data?: Array<{ name: string; language: string; status: string; category: string; components?: Array<{ type: string; text?: string }> }>;
      paging?: { next?: string };
      error?: { message?: string; code?: number };
    };
    if (!res.ok) throw new SendError([json.error?.message ?? `HTTP ${res.status}`, json.error?.code ? HINTS[json.error.code] : undefined].filter(Boolean).join(" — "), false, String(json.error?.code ?? res.status));
    for (const t of json.data ?? []) {
      const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
      out.push({ name: t.name, language: t.language, status: t.status, category: t.category, bodyText: body, bodyParams: (body.match(/\{\{\d+\}\}/g) ?? []).length });
    }
    url = json.paging?.next ?? null;
  }
  return out;
}

/** Mark an inbound message as read (blue ticks for the contact). Best effort. */
export async function markWhatsAppRead(creds: Pick<WhatsAppCredentials, "phoneNumberId" | "accessToken">, messageId: string, fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl(`${env.waGraphBase}/${env.waApiVersion}/${encodeURIComponent(creds.phoneNumberId)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${creds.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: messageId }),
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok;
}

/** WhatsApp's customer-service window: free-form text is allowed for 24h after the contact's last message. */
export function insideServiceWindow(lastInbound: Date | null | undefined, now = new Date()): boolean {
  return !!lastInbound && now.getTime() - lastInbound.getTime() < 24 * 3600_000;
}

/** Lightweight credential check: reads the phone number object. */
export async function verifyWhatsAppCredentials(
  creds: Pick<WhatsAppCredentials, "phoneNumberId" | "accessToken">,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; displayPhone?: string; verifiedName?: string; qualityRating?: string; messagingLimit?: string } | { ok: false; error: string }> {
  try {
    const url = `${env.waGraphBase}/${env.waApiVersion}/${encodeURIComponent(creds.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier`;
    const res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${creds.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = (json.error ?? {}) as { message?: string; code?: number };
      return { ok: false, error: [err.message ?? `HTTP ${res.status}`, err.code ? HINTS[err.code] : undefined].filter(Boolean).join(" — ") };
    }
    return {
      ok: true,
      displayPhone: json.display_phone_number as string,
      verifiedName: json.verified_name as string,
      qualityRating: json.quality_rating as string | undefined,
      messagingLimit: json.messaging_limit_tier as string | undefined,
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Verify Meta's X-Hub-Signature-256 header ("sha256=<hex>") over the raw body. */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = "sha256=" + hmacSha256Hex(appSecret, rawBody);
  return safeEqual(expected, header);
}

// ---- Webhook payload parsing ------------------------------------------------

export interface WaStatusEvent {
  phoneNumberId: string;
  providerMessageId: string;
  status: "sent" | "delivered" | "read" | "failed" | string;
  timestamp: Date;
  recipient: string;
  errors?: Array<{ code: number; title?: string; message?: string; error_data?: { details?: string } }>;
}

export interface WaInboundMessage {
  phoneNumberId: string;
  from: string; // E.164 with +
  providerMessageId: string;
  timestamp: Date;
  type: string;
  text: string;
  contextMessageId?: string; // id of the message being replied to
  profileName?: string;
  /** Quick-reply button payload/id (template buttons or interactive replies). */
  buttonPayload?: string;
}

/** Interpret a quick-reply button: "done" completes the loop, "later" snoozes it. */
export function quickReplyIntent(m: Pick<WaInboundMessage, "type" | "text" | "buttonPayload">): "done" | "later" | null {
  if (m.type !== "button" && m.type !== "interactive") return null;
  const key = `${m.buttonPayload ?? ""} ${m.text}`.toLowerCase();
  if (/pingloop_later|later|snooze|not now|remind/.test(key)) return "later";
  if (/pingloop_done|\bdone\b|completed|sorted|paid|yes/.test(key)) return "done";
  return null;
}

export interface WaAccountError {
  phoneNumberId: string;
  code: number;
  title: string;
}

export function parseWhatsAppWebhook(body: unknown): { statuses: WaStatusEvent[]; messages: WaInboundMessage[]; errors: WaAccountError[] } {
  const statuses: WaStatusEvent[] = [];
  const messages: WaInboundMessage[] = [];
  const errors: WaAccountError[] = [];
  const b = body as { object?: string; entry?: Array<{ changes?: Array<{ field?: string; value?: Record<string, unknown> }> }> };
  if (!b || b.object !== "whatsapp_business_account" || !Array.isArray(b.entry)) return { statuses, messages, errors };

  for (const entry of b.entry) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages" || !change.value) continue;
      const v = change.value as {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        statuses?: Array<Record<string, unknown>>;
        messages?: Array<Record<string, unknown>>;
        errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
      };
      const phoneNumberId = v.metadata?.phone_number_id ?? "";
      // Account/app-level problems (e.g. payment issues, throughput) arrive as value.errors.
      for (const e of v.errors ?? []) errors.push({ phoneNumberId, code: e.code ?? 0, title: [e.title ?? e.message, e.error_data?.details].filter(Boolean).join(" — ") });
      for (const s of v.statuses ?? []) {
        statuses.push({
          phoneNumberId,
          providerMessageId: String(s.id ?? ""),
          status: String(s.status ?? ""),
          timestamp: new Date(Number(s.timestamp ?? Date.now() / 1000) * 1000),
          recipient: "+" + String(s.recipient_id ?? "").replace(/^\+/, ""),
          errors: s.errors as WaStatusEvent["errors"],
        });
      }
      for (const m of v.messages ?? []) {
        const type = String(m.type ?? "unknown");
        let text = "";
        let buttonPayload: string | undefined;
        if (type === "text") text = (m.text as { body?: string })?.body ?? "";
        else if (type === "button") {
          text = (m.button as { text?: string })?.text ?? "";
          buttonPayload = (m.button as { payload?: string })?.payload;
        } else if (type === "interactive") {
          const i = m.interactive as { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
          text = i?.button_reply?.title ?? i?.list_reply?.title ?? "[interactive reply]";
          buttonPayload = i?.button_reply?.id ?? i?.list_reply?.id;
        } else if (type === "reaction") text = `Reacted ${(m.reaction as { emoji?: string })?.emoji ?? ""}`.trim();
        else text = `[${type} message]`;
        const from = String(m.from ?? "");
        const contact = v.contacts?.find((c) => c.wa_id === from);
        messages.push({
          phoneNumberId,
          from: "+" + from.replace(/^\+/, ""),
          providerMessageId: String(m.id ?? ""),
          timestamp: new Date(Number(m.timestamp ?? Date.now() / 1000) * 1000),
          type,
          text,
          contextMessageId: (m.context as { id?: string } | undefined)?.id,
          profileName: contact?.profile?.name,
          buttonPayload,
        });
      }
    }
  }
  return { statuses, messages, errors };
}
