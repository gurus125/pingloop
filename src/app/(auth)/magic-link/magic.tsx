"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { apiJson } from "@/lib/client-api";

// Requires a tap (not automatic) so email link scanners can't consume the single-use token.
export function MagicLink({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : "This link is incomplete.");
  async function signIn() {
    setBusy(true);
    const r = await apiJson<{ mfaRequired?: boolean; mfaChallenge?: string }>("/api/auth/magic-link/verify", "POST", { token });
    setBusy(false);
    if (!r.ok) return setError(r.data.error ?? "Could not sign in");
    if (r.data.mfaRequired && r.data.mfaChallenge) return router.replace(`/login?mfa=${encodeURIComponent(r.data.mfaChallenge)}`);
    router.replace("/dashboard");
    router.refresh();
  }
  return (
    <AuthCard title="Sign in to PingLoop" subtitle="Tap below to finish signing in on this device.">
      <div className="space-y-4">
        <FormError message={error} />
        <Button className="h-11 w-full" onClick={signIn} disabled={!token || busy} data-testid="magic-sign-in">
          {busy && <Loader2 className="animate-spin" />} Sign in
        </Button>
      </div>
    </AuthCard>
  );
}
