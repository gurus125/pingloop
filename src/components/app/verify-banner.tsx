"use client";
import { useState } from "react";
import { MailWarning, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiJson } from "@/lib/client-api";
import { useT } from "@/i18n/client";

export function VerifyBanner({ email }: { email: string }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  async function resend() {
    setBusy(true);
    const r = await apiJson("/api/auth/resend-verification");
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not send the email");
    setSent(true);
    toast.success(t("dashboard.linkSentToast", { email }));
  }
  return (
    <div className="border-b border-info/20 bg-info/8 px-4 py-2.5 text-sm md:px-8" data-testid="verify-banner">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-1">
        <MailWarning className="size-4 shrink-0 text-info" />
        <span className="flex-1">
          {t("dashboard.verifyBanner", { email: "\u0000" })
            .split("\u0000")
            .map((part, i) => (i === 0 ? part : [<b key="e" className="font-medium">{email}</b>, part]))}
        </span>
        <button onClick={resend} disabled={busy || sent} className="inline-flex items-center gap-1.5 font-medium text-info underline-offset-2 hover:underline disabled:opacity-60">
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {sent ? t("dashboard.linkSent") : t("dashboard.resendLink")}
        </button>
      </div>
    </div>
  );
}
