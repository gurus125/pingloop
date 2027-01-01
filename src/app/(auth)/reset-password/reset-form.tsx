"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/password-input";
import { Label } from "@/components/ui/label";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { apiJson } from "@/lib/client-api";

export function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(token ? null : "This reset link is incomplete. Request a new one.");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setLoading(true);
    setError(null);
    const r = await apiJson("/api/auth/reset-password", "POST", { token, password });
    setLoading(false);
    if (!r.ok) return setError(r.data.error ?? "Could not reset your password");
    toast.success("Password updated — you're signed in");
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <AuthCard
      title="Choose a new password"
      subtitle="You'll be signed out on all other devices."
      footer={
        <Link href="/forgot-password" className="font-medium text-foreground underline-offset-4 hover:underline">
          Request a new link
        </Link>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <PasswordInput id="password" autoComplete="new-password" required value={password} onChange={setPassword} className="h-11" showStrength />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className="h-11" />
        </div>
        <FormError message={error} />
        <Button type="submit" className="h-11 w-full text-[15px]" disabled={loading || !token}>
          {loading && <Loader2 className="animate-spin" />} Update password
        </Button>
      </form>
    </AuthCard>
  );
}
