"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { apiJson } from "@/lib/client-api";

// Confirmation needs a tap (not automatic on page load) so email link scanners
// can't consume the single-use token.
export function VerifyEmail() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const change = params.get("change") === "1";
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(token ? null : "This link is incomplete.");

  async function confirm() {
    setState("busy");
    const r = await apiJson("/api/auth/verify-email", "POST", { token, change });
    if (!r.ok) {
      setError(r.data.error ?? "Could not confirm your email");
      setState("idle");
      return;
    }
    setState("done");
  }

  return (
    <AuthCard title={state === "done" ? "Email confirmed" : change ? "Confirm your new email" : "Confirm your email"}>
      {state === "done" ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center text-sm text-muted-foreground">
          <CheckCircle2 className="size-10 text-primary" />
          Thanks — your email is confirmed.
          <Link href="/dashboard" className="mt-2 font-medium text-foreground underline underline-offset-4">
            Open PingLoop
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Tap below to confirm this email address for your PingLoop account.</p>
          <FormError message={error} />
          <Button className="h-11 w-full" onClick={confirm} disabled={!token || state === "busy"}>
            {state === "busy" && <Loader2 className="animate-spin" />} Confirm email
          </Button>
        </div>
      )}
    </AuthCard>
  );
}
