import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { userId, rateKey } from "../app";
import { audit } from "../audit";
import { imapSettingsFor, verifyImap } from "../channels/imap";
import { verifyPassword } from "../auth/password";

/**
 * Re-authentication (SEC-08): replacing stored channel credentials requires the account
 * password, so a hijacked session alone can't swap in an attacker's tokens.
 */
async function requirePasswordForSecrets(req: import("fastify").FastifyRequest, secrets: (string | undefined)[], currentPassword?: string) {
  if (!secrets.some((s) => s && s.length > 0) || process.env.REQUIRE_PASSWORD_FOR_SECRETS === "false") return;
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from users where id = ${req.auth!.user.id}`;
  if (!currentPassword || !u || !(await verifyPassword(currentPassword, u.password_hash))) {
    throw new HttpError(401, "Enter your account password to save new credentials.", { code: "password_required", field: "currentPassword" });
  }
}

/** Going live requires a verified email (prevents throwaway accounts from sending). */
function requireVerifiedForLive(req: import("fastify").FastifyRequest, mode: string) {
  if (mode === "live" && process.env.REQUIRE_VERIFIED_EMAIL_FOR_LIVE !== "false" && !req.auth?.user.email_verified_at) {
    throw new HttpError(403, "Confirm your email address before connecting a live channel. Check your inbox, or resend the link from the banner.", { code: "email_unverified" });
  }
}
import { env } from "../env";
import { sql } from "../db";
import { HttpError } from "../data/followups";
import { emailIntegrationSchema, whatsappIntegrationSchema } from "../validation";
import { getIntegration, getIntegrations, markIntegrationStatus, resolveChannel, saveIntegration } from "../channels/integrations";
import { sendWhatsApp, verifyWhatsAppCredentials, listWhatsAppTemplates } from "../channels/whatsapp";
import { sendEmail, verifyEmailConfig } from "../channels/email";
import { SendError } from "../channels/types";
import { normalizePhone } from "../phone";
import { logEvent } from "../engine/core";

const typeParam = z.object({ type: z.enum(["whatsapp", "email"], "Unknown integration") });

export default async function integrationRoutes(app: FastifyInstance) {
  app.get("/", async (req) => {
    const rows = await getIntegrations(userId(req));
    const email = rows.find((r) => r.type === "email");
    const [imap] = email
      ? await sql<{ last_polled_at: Date | null; last_error: string | null; processed_total: number }[]>`
          select last_polled_at, last_error, processed_total from imap_state where integration_id = ${email.id}`
      : [];
    return {
      integrations: rows.map((r) => ({
        type: r.type,
        mode: r.mode,
        config: r.config,
        hasSecret: r.has_secret,
        status: r.status,
        lastError: r.last_error,
        lastVerifiedAt: r.last_verified_at,
      })),
      webhooks: {
        whatsapp: `${env.appUrl}/api/webhooks/whatsapp`,
        whatsappVerifyTokenConfigured: !!env.waVerifyToken,
        whatsappAppSecretConfigured: !!env.waAppSecret,
        whatsappApiVersion: env.waApiVersion,
        emailInbound: `${env.appUrl}/api/webhooks/email/inbound?secret=<EMAIL_INBOUND_SECRET>`,
        emailInboundConfigured: !!env.emailInboundSecret,
        resend: `${env.appUrl}/api/webhooks/email/resend`,
        resendConfigured: !!env.resendWebhookSecret,
      },
      mockAllowed: env.allowMock,
      imap: imap ?? null,
    };
  });

  /** Remove a Gmail/Outlook OAuth connection: back to mock mode, refresh token deleted. */
  app.post("/email/oauth/disconnect", async (req) => {
    const uid = userId(req);
    const integ = await getIntegration(uid, "email");
    const cfg = (integ?.config ?? {}) as Record<string, unknown>;
    if (!integ || cfg.provider !== "oauth") throw new HttpError(409, "No Gmail or Outlook mailbox is connected");
    await saveIntegration(
      uid,
      "email",
      "mock",
      { provider: "smtp", fromName: cfg.fromName ?? "", fromEmail: cfg.fromEmail ?? "", replyTo: cfg.replyTo ?? "", imapEnabled: false },
      { refreshToken: "" },
    );
    await audit(uid, "email_oauth_disconnected", req, { provider: cfg.oauthProvider });
    return { ok: true };
  });

  /** Check that PingLoop can sign in to the mailbox it will read replies from. */
  app.post("/email/imap-test", { config: { rateLimit: { max: 10, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req) => {
    const integ = await getIntegration(userId(req), "email");
    if (!integ) throw new HttpError(409, "Save your email settings first");
    const s = await imapSettingsFor(integ.id, integ.config as Record<string, unknown>);
    if (!s) throw new HttpError(409, "Turn on reply checking and enter the IMAP host first");
    return verifyImap(s);
  });

  app.put("/:type", async (req) => {
    const { type } = typeParam.parse(req.params);
    const uid = userId(req);
    if (type === "whatsapp") {
      const v = whatsappIntegrationSchema.parse(req.body);
      requireVerifiedForLive(req, v.mode);
      await requirePasswordForSecrets(req, [v.accessToken, v.appSecret], v.currentPassword);
      if (v.mode === "live" && !v.phoneNumberId) throw new HttpError(422, "Phone number ID is required for live mode");
      if (v.useTemplate && !v.templateName) throw new HttpError(422, "Template name is required when templates are on");
      const row = await saveIntegration(
        uid,
        "whatsapp",
        v.mode,
        {
          phoneNumberId: v.phoneNumberId,
          businessAccountId: v.businessAccountId,
          displayPhone: v.displayPhone,
          useTemplate: v.useTemplate,
          templateName: v.templateName,
          templateLanguage: v.templateLanguage,
          templateHasBodyParam: v.templateHasBodyParam,
          templateParams: v.templateParams,
          mediaTemplateImage: v.mediaTemplateImage,
          mediaTemplateDocument: v.mediaTemplateDocument,
        },
        { accessToken: v.accessToken, appSecret: v.appSecret },
      );
      await audit(uid, "integration_saved", req, { type, mode: v.mode, secretChanged: !!(v.accessToken || v.appSecret) });
      if (v.mode === "live" && !row.has_secret) throw new HttpError(422, "Saved, but an access token is required for live mode");
      return { ok: true, hasSecret: row.has_secret };
    }
    const v = emailIntegrationSchema.parse(req.body);
    requireVerifiedForLive(req, v.mode);
    await requirePasswordForSecrets(req, [v.smtpPassword, v.resendApiKey, v.imapPassword], v.currentPassword);
    if (v.imapEnabled && !v.imapHost) throw new HttpError(422, "IMAP host is required to check replies", { field: "imapHost" });
    if (v.mode === "live" && !v.fromEmail) throw new HttpError(422, "From address is required for live mode");
    if (v.mode === "live" && v.provider === "smtp" && !v.smtpHost) throw new HttpError(422, "SMTP host is required");
    const row = await saveIntegration(
      uid,
      "email",
      v.mode,
      {
        provider: v.provider,
        fromName: v.fromName,
        fromEmail: v.fromEmail,
        replyTo: v.replyTo,
        smtpHost: v.smtpHost,
        smtpPort: v.smtpPort,
        smtpSecure: v.smtpSecure,
        smtpUser: v.smtpUser,
        imapEnabled: v.imapEnabled,
        imapHost: v.imapHost,
        imapPort: v.imapPort,
        imapSecure: v.imapSecure,
        imapUser: v.imapUser,
      },
      // Saving a manual SMTP/Resend setup replaces a Gmail/Outlook OAuth connection.
      { smtpPassword: v.smtpPassword, resendApiKey: v.resendApiKey, imapPassword: v.imapPassword, refreshToken: "" },
    );
    await audit(uid, "integration_saved", req, { type, mode: v.mode, secretChanged: !!(v.smtpPassword || v.resendApiKey) });
    return { ok: true, hasSecret: row.has_secret };
  });

  /** Approved message templates from the WhatsApp Business Account (for the template picker). */
  app.get("/whatsapp/templates", { config: { rateLimit: { max: 20, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req) => {
    const resolved = await resolveChannel(userId(req), "whatsapp");
    if (resolved.mode !== "live" || resolved.type !== "whatsapp") throw new HttpError(409, "Switch WhatsApp to Live and save your credentials first");
    try {
      const all = await listWhatsAppTemplates(resolved.creds);
      return { items: all.filter((t) => t.status === "APPROVED"), total: all.length };
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  /** Verify stored credentials and optionally send a real test message. */
  app.post("/:type/test", { config: { rateLimit: { max: 10, timeWindow: "1 minute", keyGenerator: rateKey } } }, async (req) => {
    const { type } = typeParam.parse(req.params);
    const uid = userId(req);
    const { to, message } = z.object({ to: z.string().trim().max(200).optional(), message: z.string().trim().max(1000).optional() }).parse(req.body ?? {});
    const integ = await getIntegration(uid, type);
    const resolved = await resolveChannel(uid, type);
    if (resolved.mode === "unavailable") {
      if (integ) await markIntegrationStatus(integ.id, false, resolved.reason);
      return { ok: false, mode: "unavailable", error: resolved.reason };
    }
    if (resolved.mode === "mock") {
      return {
        ok: true,
        mode: "mock",
        note: "Mock mode: messages are recorded as “simulated” and are not sent to anyone. Switch to Live and add credentials to send for real.",
      };
    }
    const check = resolved.type === "whatsapp" ? await verifyWhatsAppCredentials(resolved.creds) : await verifyEmailConfig(resolved.config);
    await markIntegrationStatus(resolved.integrationId, check.ok, check.ok ? null : check.error);
    if (!check.ok) return { ok: false, mode: "live", error: check.error };
    if (!to) return { ok: true, mode: "live", verified: true, details: check };

    const address = type === "whatsapp" ? normalizePhone(to) : to.toLowerCase();
    if (!address || (type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address))) {
      throw new HttpError(422, type === "whatsapp" ? "Use international format, e.g. +91 98765 43210" : "Enter a valid email");
    }
    const body = message || "✅ PingLoop test message — your channel is connected.";
    const [row] = await sql<{ id: string }[]>`
      insert into messages (user_id, direction, channel, kind, subject, body, to_address, status)
      values (${uid}, 'outbound', ${type}, 'test', ${type === "email" ? "PingLoop test email" : null}, ${body}, ${address}, 'sending')
      returning id`;
    try {
      const r =
        resolved.type === "whatsapp"
          ? await sendWhatsApp(resolved.creds, { to: address, body })
          : await sendEmail(resolved.config, { messageId: row.id, to: address, subject: "PingLoop test email", text: body });
      await sql`update messages set status = 'sent', provider = ${r.provider}, provider_message_id = ${r.providerMessageId}, sent_at = now() where id = ${row.id}`;
      await logEvent(row.id, uid, "sent", { provider: r.provider, provider_message_id: r.providerMessageId });
      return { ok: true, mode: "live", sent: true, providerMessageId: r.providerMessageId };
    } catch (e) {
      const err = e instanceof SendError ? e : new SendError((e as Error).message, false);
      await sql`update messages set status = 'failed', error_code = ${err.code}, error_message = ${err.message}, failed_at = now() where id = ${row.id}`;
      await logEvent(row.id, uid, "failed", { error: err.message, code: err.code });
      return { ok: false, mode: "live", error: err.message };
    }
  });
}
