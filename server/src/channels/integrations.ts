import { sql } from "../db";
import { decryptJson, encryptJson } from "../crypto";
import { env } from "../env";
import type { Channel } from "../../../shared/types";
import type { WhatsAppCredentials } from "./whatsapp";
import type { EmailConfig } from "./email";

export interface WhatsAppConfigPublic {
  phoneNumberId?: string;
  businessAccountId?: string;
  displayPhone?: string;
  useTemplate?: boolean;
  templateName?: string;
  templateLanguage?: string;
  templateHasBodyParam?: boolean;
  templateParams?: "message" | "name_message";
  mediaTemplateImage?: string;
  mediaTemplateDocument?: string;
}
export interface WhatsAppSecrets {
  accessToken?: string;
  appSecret?: string;
}
export interface EmailConfigPublic {
  provider?: "smtp" | "resend" | "oauth";
  oauthProvider?: "google" | "microsoft";
  fromName?: string;
  fromEmail?: string;
  replyTo?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
}
export interface EmailSecrets {
  smtpPassword?: string;
  resendApiKey?: string;
  refreshToken?: string;
  imapPassword?: string;
}

export interface IntegrationRow {
  id: string;
  user_id: string;
  type: Channel;
  mode: "mock" | "live";
  config: Record<string, unknown>;
  has_secret: boolean;
  status: "unverified" | "ok" | "error";
  last_error: string | null;
  last_verified_at: Date | null;
  updated_at: Date;
}

export type ResolvedChannel =
  | { mode: "live"; type: "whatsapp"; integrationId: string; creds: WhatsAppCredentials }
  | { mode: "live"; type: "email"; integrationId: string; config: EmailConfig }
  | { mode: "mock"; type: Channel; integrationId: string | null }
  | { mode: "unavailable"; type: Channel; reason: string };

export async function getIntegrations(userId: string): Promise<IntegrationRow[]> {
  return sql<IntegrationRow[]>`select * from integrations where user_id = ${userId} order by type`;
}

export async function getIntegration(userId: string, type: Channel): Promise<IntegrationRow | null> {
  const [row] = await sql<IntegrationRow[]>`select * from integrations where user_id = ${userId} and type = ${type}`;
  return row ?? null;
}

export async function getSecrets<T>(integrationId: string): Promise<T | null> {
  const [row] = await sql<{ ciphertext: string }[]>`select ciphertext from integration_secrets where integration_id = ${integrationId}`;
  if (!row) return null;
  return decryptJson<T>(row.ciphertext);
}

/**
 * Upsert an integration. `secrets` fields that are undefined keep their stored value;
 * empty strings clear them.
 */
export async function saveIntegration(
  userId: string,
  type: Channel,
  mode: "mock" | "live",
  config: Record<string, unknown>,
  secretsPatch: Record<string, string | undefined>,
): Promise<IntegrationRow> {
  return sql.begin(async (tx) => {
    const [row] = await tx<IntegrationRow[]>`
      insert into integrations (user_id, type, mode, config, status, last_error)
      values (${userId}, ${type}, ${mode}, ${tx.json(config as never)}, 'unverified', null)
      on conflict (user_id, type) do update
        set mode = excluded.mode, config = excluded.config, status = 'unverified', last_error = null
      returning *`;
    const [existing] = await tx<{ ciphertext: string }[]>`select ciphertext from integration_secrets where integration_id = ${row.id}`;
    const current = existing ? decryptJson<Record<string, string>>(existing.ciphertext) : {};
    const merged: Record<string, string> = { ...current };
    for (const [k, v] of Object.entries(secretsPatch)) {
      if (v === undefined) continue;
      if (v === "") delete merged[k];
      else merged[k] = v;
    }
    const hasSecret = Object.keys(merged).length > 0;
    if (hasSecret) {
      await tx`
        insert into integration_secrets (integration_id, ciphertext) values (${row.id}, ${encryptJson(merged)})
        on conflict (integration_id) do update set ciphertext = excluded.ciphertext, updated_at = now()`;
    } else {
      await tx`delete from integration_secrets where integration_id = ${row.id}`;
    }
    const [updated] = await tx<IntegrationRow[]>`update integrations set has_secret = ${hasSecret} where id = ${row.id} returning *`;
    return updated;
  });
}

export async function markIntegrationStatus(id: string, ok: boolean, error?: string | null) {
  await sql`
    update integrations
       set status = ${ok ? "ok" : "error"}, last_error = ${ok ? null : (error ?? "Unknown error")},
           last_verified_at = now()
     where id = ${id}`;
}

export async function resolveChannel(userId: string, type: Channel): Promise<ResolvedChannel> {
  const integ = await getIntegration(userId, type);
  if (!integ || integ.mode === "mock") {
    if (!env.allowMock) return { mode: "unavailable", type, reason: `${type === "whatsapp" ? "WhatsApp" : "Email"} is not connected` };
    return { mode: "mock", type, integrationId: integ?.id ?? null };
  }
  if (type === "whatsapp") {
    const cfg = integ.config as WhatsAppConfigPublic;
    const secrets = (await getSecrets<WhatsAppSecrets>(integ.id)) ?? {};
    if (!cfg.phoneNumberId || !secrets.accessToken) {
      return { mode: "unavailable", type, reason: "WhatsApp is set to live but the phone number ID or access token is missing" };
    }
    return {
      mode: "live",
      type: "whatsapp",
      integrationId: integ.id,
      creds: {
        phoneNumberId: cfg.phoneNumberId,
        accessToken: secrets.accessToken,
        businessAccountId: cfg.businessAccountId,
        useTemplate: cfg.useTemplate,
        templateName: cfg.templateName,
        templateLanguage: cfg.templateLanguage,
        templateHasBodyParam: cfg.templateHasBodyParam,
        templateParams: cfg.templateParams,
        mediaTemplateImage: cfg.mediaTemplateImage || undefined,
        mediaTemplateDocument: cfg.mediaTemplateDocument || undefined,
      },
    };
  }
  const cfg = integ.config as EmailConfigPublic;
  const secrets = (await getSecrets<EmailSecrets>(integ.id)) ?? {};
  if (!cfg.fromEmail) return { mode: "unavailable", type, reason: "Email is set to live but no From address is configured" };
  const provider = cfg.provider ?? "smtp";
  if (provider === "resend" && !secrets.resendApiKey) return { mode: "unavailable", type, reason: "Resend API key is missing" };
  if (provider === "smtp" && !cfg.smtpHost) return { mode: "unavailable", type, reason: "SMTP host is missing" };
  if (provider === "oauth" && !secrets.refreshToken) return { mode: "unavailable", type, reason: "Reconnect your mailbox: the Google/Microsoft connection is missing" };
  return {
    mode: "live",
    type: "email",
    integrationId: integ.id,
    config: {
      provider,
      fromName: cfg.fromName,
      fromEmail: cfg.fromEmail,
      replyTo: cfg.replyTo,
      smtpHost: cfg.smtpHost,
      smtpPort: cfg.smtpPort,
      smtpSecure: cfg.smtpSecure,
      smtpUser: cfg.smtpUser,
      smtpPassword: secrets.smtpPassword,
      resendApiKey: secrets.resendApiKey,
      oauthProvider: cfg.oauthProvider,
      refreshToken: secrets.refreshToken,
    },
  };
}

/** Find the WhatsApp integration that owns a Meta phone_number_id (webhook routing). */
export async function findWhatsAppIntegrationsByPhoneNumberId(phoneNumberId: string) {
  return sql<IntegrationRow[]>`
    select * from integrations where type = 'whatsapp' and config ->> 'phoneNumberId' = ${phoneNumberId}`;
}
