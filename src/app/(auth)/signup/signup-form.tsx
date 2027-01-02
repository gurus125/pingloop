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

export function SignupForm({ google = false }: { google?: boolean }) {
  const router = useRouter();
  const { t, locale } = useT();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError(t("auth.passwordTooShort"));
    setLoading(true);
    setError(null);
    const r = await apiJson("/api/auth/register", "POST", { email: email.trim(), password, name: name.trim() || null, locale });
    setLoading(false);
    if (!r.ok) return setError(r.data.error ?? "Could not create your account");
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <AuthCard
      title={t("auth.createAccountTitle")}
      subtitle={t("common.tagline")}
      footer={
        <>
          {t("auth.haveAccount")}{" "}
          <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("auth.signIn")}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {google && <GoogleButton signup />}
        <div className="space-y-1.5">
          <Label htmlFor="name">{t("auth.yourName")}</Label>
          <Input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="h-11" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">{t("auth.email")}</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-11" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">{t("auth.password")}</Label>
          <PasswordInput id="password" autoComplete="new-password" required minLength={8} value={password} onChange={setPassword} className="h-11" showStrength />
          {!password && <p className="text-xs text-muted-foreground">At least 8 characters.</p>}
        </div>
        <FormError message={error} />
        <Button type="submit" className="h-11 w-full text-[15px]" disabled={loading}>
          {loading && <Loader2 className="animate-spin" />} {t("auth.createAccount")}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          By creating an account you agree to the{" "}
          <Link href="/terms" className="underline underline-offset-2">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline underline-offset-2">
            Privacy Policy
          </Link>
          , including messaging only people who have agreed to hear from you.
        </p>
      </form>
    </AuthCard>
  );
}
