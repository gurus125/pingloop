import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getIntegrations } from "@/lib/channels/integrations";
import { env } from "@/lib/env";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { WhatsAppForm, EmailForm } from "./forms";

export const metadata: Metadata = { title: "Channels" };

export default async function IntegrationsPage() {
  const user = await requireUser();
  const rows = await getIntegrations(user.id);
  const wa = rows.find((r) => r.type === "whatsapp");
  const em = rows.find((r) => r.type === "email");
  const common = (r: typeof wa) =>
    r
      ? { mode: r.mode, hasSecret: r.has_secret, status: r.status, lastError: r.last_error, lastVerifiedAt: r.last_verified_at?.toISOString() ?? null }
      : { mode: "mock" as const, hasSecret: false, status: "unverified" as const, lastError: null, lastVerifiedAt: null };
  return (
    <PageContainer className="max-w-3xl">
      <Link href="/settings" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:hidden">
        <ArrowLeft className="size-4" /> Settings
      </Link>
      <PageHeader
        title="Channels"
        description="Connect the official WhatsApp Business Cloud API and your email sender. Until a channel is live it runs in clearly-labelled mock mode."
      />
      <div className="space-y-6">
        <WhatsAppForm
          initial={{ ...common(wa), config: (wa?.config ?? {}) as Record<string, string | boolean> }}
          webhook={{
            url: `${env.appUrl}/api/webhooks/whatsapp`,
            verifyTokenSet: !!env.waVerifyToken,
            appSecretSet: !!env.waAppSecret,
            apiVersion: env.waApiVersion,
          }}
        />
        <EmailForm
          initial={{ ...common(em), config: (em?.config ?? {}) as Record<string, string | number | boolean> }}
          webhook={{
            inboundUrl: `${env.appUrl}/api/webhooks/email/inbound?secret=<EMAIL_INBOUND_SECRET>`,
            inboundSet: !!env.emailInboundSecret,
            resendUrl: `${env.appUrl}/api/webhooks/email/resend`,
            resendSet: !!env.resendWebhookSecret,
          }}
        />
      </div>
    </PageContainer>
  );
}
