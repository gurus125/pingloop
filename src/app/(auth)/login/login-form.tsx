"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/password-input";
import { Label } from "@/components/ui/label";
import { apiJson } from "@/lib/client-api";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { GoogleButton } from "@/components/auth/google-button";
import { useT } from "@/i18n/client";

export function LoginForm({
  next,
  initialError,
  initialChallenge = null,
  google = false,
}: {
  next: string | null;
  initialError: string | null;
  initialChallenge?: string | null;
  google?: boolean;
}) {
  const router = useRouter();
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const { t } = useT();
  const [loading, setLoading] = useState(false);
  // Two-factor step
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(initialChallenge);
  const [magic, setMagic] = useState<"off" | "form" | "sent">("off");

  async function sendMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const r = await apiJson("/api/auth/magic-link", "POST", { email: email.trim() });
    setLoading(false);
    if (!r.ok) return setError(r.data.error ?? "Could not send the link");
    setMagic("sent");
  }
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const r = await apiJson<{ mfaRequired?: boolean; mfaChallenge?: string }>("/api/auth/login", "POST", { email: email.trim(), password });
    if (!r.ok) {
      setError(r.data.error ?? "Could not sign in");
      setLoading(false);
      return;
    }
    if (r.data.mfaRequired && r.data.mfaChallenge) {
      setMfaChallenge(r.data.mfaChallenge);
      setPassword("");
      setLoading(false);
      return;
    }
    router.replace(safeNext);
    router.refresh();
  }

  async function onSubmitCode(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const r = await apiJson("/api/auth/login/mfa", "POST", { mfaChallenge, ...(useRecovery ? { recoveryCode: code } : { code }) });
    if (!r.ok) {
      setError(r.data.error ?? "Could not verify the code");
      setLoading(false);
      if (r.status === 401 && /expired/.test(r.data.error ?? "")) setMfaChallenge(null);
      return;
    }
    router.replace(safeNext);
    router.refresh();
  }

  if (magic !== "off") {
    return (
      <AuthCard title="Sign in with a link" subtitle={magic === "sent" ? undefined : "We'll email you a one-time sign-in link."}>
        {magic === "sent" ? (
          <p className="py-2 text-center text-sm text-muted-foreground" data-testid="magic-sent">
            If an account exists for {email}, a sign-in link is on its way. It expires in 15 minutes.
          </p>
        ) : (
          <form onSubmit={sendMagicLink} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="magic-email">Email</Label>
              <Input id="magic-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-11" />
            </div>
            <FormError message={error} />
            <Button type="submit" className="h-11 w-full text-[15px]" disabled={loading}>
              {loading && <Loader2 className="animate-spin" />} Email me a link
            </Button>
          </form>
        )}
        <button type="button" onClick={() => setMagic("off")} className="mt-3 w-full text-center text-xs text-muted-foreground hover:text-foreground">
          Use my password instead
        </button>
      </AuthCard>
    );
  }

  if (mfaChallenge) {
    return (
      <AuthCard title="Two-step verification" subtitle={useRecovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your authenticator app."}>
        <form onSubmit={onSubmitCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="code">{useRecovery ? "Recovery code" : "Authentication code"}</Label>
            <Input
              id="code"
              inputMode={useRecovery ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoFocus
              required
              maxLength={useRecovery ? 20 : 6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-11 text-center font-mono text-lg tracking-[0.3em]"
              data-testid="mfa-code"
            />
          </div>
          <FormError message={error} />
          <Button type="submit" className="h-11 w-full text-[15px]" disabled={loading}>
            {loading && <Loader2 className="animate-spin" />} Verify
          </Button>
          <button
            type="button"
            onClick={() => {
              setUseRecovery((v) => !v);
              setCode("");
              setError(null);
            }}
            className="w-full text-center text-xs text-muted-foreground hover:text-foreground"
          >
            {useRecovery ? "Use an authenticator code instead" : "Lost your device? Use a recovery code"}
          </button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={t("auth.welcomeBack")}
      subtitle={t("auth.signInSubtitle")}
      footer={
        <>
          {t("auth.newHere")}{" "}
          <Link href="/signup" className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("auth.createAccountLink")}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {google && <GoogleButton next={next} />}
        <div className="space-y-1.5">
          <Label htmlFor="email">{t("auth.email")}</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-11" />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">{t("auth.password")}</Label>
            <Link href="/forgot-password" className="text-xs text-muted-foreground hover:text-foreground">
              {t("auth.forgotPassword")}
            </Link>
          </div>
          <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={setPassword} className="h-11" />
        </div>
        <FormError message={error} />
        <Button type="submit" className="h-11 w-full text-[15px]" disabled={loading}>
          {loading && <Loader2 className="animate-spin" />} {t("auth.signIn")}
        </Button>
        <button type="button" onClick={() => setMagic("form")} className="w-full text-center text-xs text-muted-foreground hover:text-foreground" data-testid="use-magic-link">
          {t("auth.emailLinkInstead")}
        </button>
      </form>
    </AuthCard>
  );
}
