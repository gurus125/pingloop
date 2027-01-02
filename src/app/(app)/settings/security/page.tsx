import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { api, requireUser } from "@/lib/api";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { AppLockSetting } from "@/components/app/app-lock-setting";
import { Sessions, DataControls, ChangeEmail, TwoFactor, ApiTokens, type SessionRow, type ApiTokenRow } from "./controls";

export const metadata: Metadata = { title: "Security & data" };

export default async function SecurityPage() {
  const [{ items }, me, mfa, tokens] = await Promise.all([
    api<{ items: SessionRow[] }>("/api/auth/sessions"),
    requireUser(),
    api<{ enabled: boolean; recoveryCodesLeft: number }>("/api/auth/mfa"),
    api<{ items: ApiTokenRow[] }>("/api/auth/tokens"),
  ]);
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/settings" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Settings
      </Link>
      <PageHeader title="Security & data" />
      <div className="space-y-6">
        <AppLockSetting />
        <Sessions items={items.map((s) => ({ ...s, last_used_at: new Date(s.last_used_at).toISOString(), created_at: new Date(s.created_at).toISOString() }))} />
        <TwoFactor enabled={mfa.enabled} recoveryCodesLeft={mfa.recoveryCodesLeft} />
        <ChangeEmail current={me.user.email} />
        <ApiTokens
          items={tokens.items.map((t) => ({
            ...t,
            last_used_at: t.last_used_at ? new Date(t.last_used_at).toISOString() : null,
            expires_at: t.expires_at ? new Date(t.expires_at).toISOString() : null,
          }))}
        />
        <DataControls />
      </div>
    </PageContainer>
  );
}
