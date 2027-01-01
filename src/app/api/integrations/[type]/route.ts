import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { emailIntegrationSchema, whatsappIntegrationSchema } from "@/lib/validation";
import { saveIntegration } from "@/lib/channels/integrations";
import { HttpError } from "@/lib/data/followups";

type Ctx = { params: Promise<{ type: string }> };

export const PUT = apiHandler<Ctx>(async (req, { params }) => {
  const user = await requireApiUser(req);
  const { type } = await params;
  const body = await req.json();
  if (type === "whatsapp") {
    const v = whatsappIntegrationSchema.parse(body);
    if (v.mode === "live" && !v.phoneNumberId) throw new HttpError(422, "Phone number ID is required for live mode");
    if (v.useTemplate && !v.templateName) throw new HttpError(422, "Template name is required when templates are on");
    const row = await saveIntegration(
      user.id,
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
      },
      { accessToken: v.accessToken, appSecret: v.appSecret },
    );
    if (v.mode === "live" && !row.has_secret) throw new HttpError(422, "Saved, but an access token is required for live mode");
    return NextResponse.json({ ok: true, hasSecret: row.has_secret });
  }
  if (type === "email") {
    const v = emailIntegrationSchema.parse(body);
    if (v.mode === "live" && !v.fromEmail) throw new HttpError(422, "From address is required for live mode");
    if (v.mode === "live" && v.provider === "smtp" && !v.smtpHost) throw new HttpError(422, "SMTP host is required");
    const row = await saveIntegration(
      user.id,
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
      },
      { smtpPassword: v.smtpPassword, resendApiKey: v.resendApiKey },
    );
    return NextResponse.json({ ok: true, hasSecret: row.has_secret });
  }
  throw new HttpError(404, "Unknown integration");
});
