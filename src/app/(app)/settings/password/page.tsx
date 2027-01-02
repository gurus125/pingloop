"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/password-input";
import { Label } from "@/components/ui/label";
import { FormError } from "@/components/auth/auth-card";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { apiJson } from "@/lib/client-api";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setError("New passwords don't match.");
    setLoading(true);
    setError(null);
    const r = await apiJson("/api/auth/change-password", "POST", { currentPassword: current, newPassword: next });
    setLoading(false);
    if (!r.ok) return setError(r.data.error ?? "Could not change password");
    toast.success("Password changed. Other devices were signed out.");
    router.push("/settings");
  }

  return (
    <PageContainer className="max-w-md">
      <Link href="/settings" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Settings
      </Link>
      <PageHeader title="Change password" />
      <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="space-y-1.5">
          <Label htmlFor="cur">Current password</Label>
          <PasswordInput id="cur" autoComplete="current-password" required value={current} onChange={setCurrent} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="new">New password</Label>
          <PasswordInput id="new" autoComplete="new-password" required minLength={8} value={next} onChange={setNext} showStrength />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="conf">Confirm new password</Label>
          <Input id="conf" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <FormError message={error} />
        <Button type="submit" disabled={loading} className="h-10 w-full">
          {loading && <Loader2 className="animate-spin" />} Change password
        </Button>
      </form>
    </PageContainer>
  );
}
