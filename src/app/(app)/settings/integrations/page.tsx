import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { api } from "@/lib/api";
import type { IntegrationView } from "@shared/types";

interface IntegrationsResponse {
  integrations: IntegrationView[];
  webhooks: {
    whatsapp: string;
    whatsappVerifyTokenConfigured: boolean;
    whatsappAppSecretConfigured: boolean;
    whatsappApiVersion: string;
    emailInbound: string;
    emailInboundConfigured: boolean;
    resend: string;
    resendConfigured: boolean;
  };
  imap: { last_polled_at: Date | null; last_error: string | null; processed_total: number } | null;
}
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { WhatsAppForm, EmailForm } from "./forms";
import { getOAuthProviders } from "@/lib/oauth-providers";
import { OutgoingWebhooks, type Endpoint } from "./webhooks";

export const metadata: Metadata = { title: "Channels" };

export default async function IntegrationsPage({ searchParams }: PageProps<"/settings/integrations">) {
  const [{ integrations: rows, webhooks, imap }, { items: endpoints }, providers, sp] = await Promise.all([
    api<IntegrationsResponse>("/api/integrations"),
    api<{ items: Endpoint[] }>("/api/webhook-endpoints"),
    getOAuthProviders(),
    searchParams,
  ]);
  const wa = rows.find((r) => r.type === "whatsapp");
  const em = rows.find((r) => r.type === "email");
  const common = (r: typeof wa) =>
    r
      ? { mode: r.mode, hasSecret: r.hasSecret, status: r.status, lastError: r.lastError, lastVerifiedAt: r.lastVerifiedAt?.toISOString() ?? null }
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
      {typeof sp.connected === "string" && (
        <p role="status" className="mb-4 rounded-xl bg-success/10 p-3 text-sm text-success" data-testid="oauth-banner">
          {sp.connected === "microsoft" ? "Outlook" : "Gmail"} connected. Follow-ups now send from your mailbox — send a test below.
        </p>
      )}
      {typeof sp.oauth_error === "string" && (
        <p role="alert" className="mb-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
          {sp.oauth_error.slice(0, 300)}
        </p>
      )}
      <div className="space-y-6">
        <WhatsAppForm
          initial={{ ...common(wa), config: (wa?.config ?? {}) as Record<string, string | boolean> }}
          webhook={{
            url: webhooks.whatsapp,
            verifyTokenSet: webhooks.whatsappVerifyTokenConfigured,
            appSecretSet: webhooks.whatsappAppSecretConfigured,
            apiVersion: webhooks.whatsappApiVersion,
          }}
        />
        <EmailForm
          initial={{ ...common(em), config: (em?.config ?? {}) as Record<string, string | number | boolean> }}
          webhook={{
            inboundUrl: webhooks.emailInbound,
            inboundSet: webhooks.emailInboundConfigured,
            resendUrl: webhooks.resend,
            resendSet: webhooks.resendConfigured,
          }}
          imapStatus={imap ? { ...imap, last_polled_at: imap.last_polled_at ? new Date(imap.last_polled_at).toISOString() : null } : null}
          oauthMail={providers.mail}
        />
        <OutgoingWebhooks items={endpoints.map((e) => ({ ...e, last_delivery_at: e.last_delivery_at ? new Date(e.last_delivery_at).toISOString() : null }))} />
      </div>
    </PageContainer>
  );
}
