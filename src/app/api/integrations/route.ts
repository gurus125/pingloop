import { NextResponse } from "next/server";
import { apiHandler, requireApiUser } from "@/lib/auth";
import { getIntegrations } from "@/lib/channels/integrations";
import { env } from "@/lib/env";

export const GET = apiHandler(async (req) => {
  const user = await requireApiUser(req);
  const rows = await getIntegrations(user.id);
  return NextResponse.json({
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
      emailInbound: `${env.appUrl}/api/webhooks/email/inbound?secret=…`,
      emailInboundConfigured: !!env.emailInboundSecret,
      resend: `${env.appUrl}/api/webhooks/email/resend`,
      resendConfigured: !!env.resendWebhookSecret,
    },
    mockAllowed: env.allowMock,
  });
});
