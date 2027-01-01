"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Laptop, Loader2, Smartphone, Trash2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { apiJson } from "@/lib/client-api";
import { relative } from "@/lib/format";

export interface SessionRow {
  id: string;
  user_agent: string | null;
  ip: string | null;
  created_at: string | Date;
  last_used_at: string | Date;
  current: boolean;
}

function describe(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: "Unknown device", mobile: false };
  const mobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "Device";
  const browser = /wv\)|; wv/i.test(ua) ? "PingLoop app" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : /node|curl|okhttp/i.test(ua) ? "API client" : "Browser";
  return { label: `${browser} on ${os}`, mobile };
}

export function Sessions({ items }: { items: SessionRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  async function revoke(id: string) {
    setBusy(id);
    const r = await apiJson(`/api/auth/sessions/${id}`, "DELETE");
    setBusy(null);
    if (!r.ok) return toast.error(r.data.error ?? "Could not sign out that device");
    toast.success("Device signed out");
    router.refresh();
  }
  async function revokeOthers() {
    setBusy("others");
    const r = await apiJson<{ revoked: number }>("/api/auth/sessions/revoke-others");
    setBusy(null);
    if (!r.ok) return toast.error(r.data.error ?? "Failed");
    toast.success(`Signed out ${r.data.revoked} other device${r.data.revoked === 1 ? "" : "s"}`);
    router.refresh();
  }
  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex items-center justify-between border-b p-4">
        <div>
          <h2 className="font-medium">Signed-in devices</h2>
          <p className="text-xs text-muted-foreground">Sign out anything you don&apos;t recognise.</p>
        </div>
        {items.length > 1 && (
          <Button variant="outline" size="sm" className="h-8" onClick={revokeOthers} disabled={!!busy} data-testid="revoke-others">
            {busy === "others" ? <Loader2 className="animate-spin" /> : <LogOut />} Sign out others
          </Button>
        )}
      </div>
      <div className="divide-y">
        {items.map((s) => {
          const d = describe(s.user_agent);
          return (
            <div key={s.id} className="flex items-center gap-3 px-4 py-3" data-testid="session-row">
              {d.mobile ? <Smartphone className="size-5 text-muted-foreground" /> : <Laptop className="size-5 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {d.label}
                  {s.current && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">This device</span>}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {s.ip ?? "unknown IP"} · active {relative(s.last_used_at)}
                </div>
              </div>
              {!s.current && (
                <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" onClick={() => revoke(s.id)} disabled={!!busy}>
                  {busy === s.id ? <Loader2 className="animate-spin" /> : "Sign out"}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface ApiTokenRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
}

export function ApiTokens({ items }: { items: ApiTokenRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [write, setWrite] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await apiJson<{ token: string }>("/api/auth/tokens", "POST", { name, scopes: write ? ["read", "write"] : ["read"], expiresInDays: 365 });
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not create token");
    setCreated(r.data.token);
    setName("");
    router.refresh();
  }
  async function revoke(id: string) {
    if (!window.confirm("Revoke this token? Anything using it stops working.")) return;
    const r = await apiJson(`/api/auth/tokens/${id}`, "DELETE");
    if (!r.ok) return toast.error(r.data.error ?? "Could not revoke");
    router.refresh();
  }
  return (
    <section className="rounded-2xl border bg-card p-4" data-testid="tokens-card">
      <h2 className="font-medium">API tokens</h2>
      <p className="mb-3 text-xs text-muted-foreground">For scripts and automations: <code>Authorization: Bearer plt_…</code>. Tokens can&apos;t change your password, 2FA or account. See /api/docs.json.</p>
      {created && (
        <div className="mb-3 space-y-1.5 rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm" data-testid="new-token">
          <p className="font-medium">Copy this token now — it won&apos;t be shown again.</p>
          <code className="block rounded-lg border bg-background px-2.5 py-2 font-mono text-[11px] break-all">{created}</code>
        </div>
      )}
      {items.length > 0 && (
        <div className="mb-3 divide-y rounded-xl border">
          {items.map((t) => (
            <div key={t.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t.name}</div>
                <div className="text-xs text-muted-foreground">
                  <code>{t.prefix}…</code> · {t.scopes.includes("write") ? "read & write" : "read-only"} · {t.last_used_at ? `used ${relative(t.last_used_at)}` : "never used"}
                  {t.expires_at ? ` · expires ${new Date(t.expires_at).toLocaleDateString()}` : ""}
                </div>
              </div>
              <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" onClick={() => revoke(t.id)}>
                Revoke
              </Button>
            </div>
          ))}
        </div>
      )}
      <form onSubmit={create} className="flex flex-wrap gap-2">
        <Input required maxLength={80} placeholder="Token name, e.g. Zapier" aria-label="Token name" value={name} onChange={(e) => setName(e.target.value)} className="h-9 min-w-40 flex-1" />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> Allow changes (write)
        </label>
        <Button type="submit" className="h-9" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Create token
        </Button>
      </form>
    </section>
  );
}

export function TwoFactor({ enabled, recoveryCodesLeft }: { enabled: boolean; recoveryCodesLeft: number }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    const r = await apiJson<{ secret: string; qrSvg: string }>("/api/auth/mfa/setup");
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not start setup");
    setSetup(r.data);
  }
  async function enable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await apiJson<{ recoveryCodes: string[] }>("/api/auth/mfa/enable", "POST", { code });
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Code not accepted");
    setCodes(r.data.recoveryCodes);
    setSetup(null);
    setCode("");
    toast.success("Two-factor authentication is on");
  }
  async function disable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await apiJson("/api/auth/mfa/disable", "POST", { password, code });
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not turn off 2FA");
    toast.success("Two-factor authentication turned off");
    setPassword("");
    setCode("");
    router.refresh();
  }

  return (
    <section className="rounded-2xl border bg-card p-4" data-testid="mfa-card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">Two-factor authentication</h2>
          <p className="text-xs text-muted-foreground">Require a code from an authenticator app when signing in.</p>
        </div>
        <span className={enabled || codes ? "rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-semibold text-success" : "rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"}>
          {enabled || codes ? "On" : "Off"}
        </span>
      </div>
      {codes ? (
        <div className="space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-3" data-testid="recovery-codes">
          <p className="text-sm font-medium">Save these recovery codes somewhere safe. Each works once if you lose your phone.</p>
          <div className="grid grid-cols-2 gap-1 font-mono text-sm">
            {codes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => navigator.clipboard?.writeText(codes.join("\n"))}>
            Copy codes
          </Button>
          <Button type="button" size="sm" className="ml-2 h-8" onClick={() => (setCodes(null), router.refresh())}>
            I&apos;ve saved them
          </Button>
        </div>
      ) : enabled ? (
        <form onSubmit={disable} className="space-y-2">
          <p className="text-xs text-muted-foreground">{recoveryCodesLeft} recovery code{recoveryCodesLeft === 1 ? "" : "s"} left.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input type="password" required placeholder="Password" aria-label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-9" />
            <Input required placeholder="Code or recovery code" aria-label="Authentication code" value={code} onChange={(e) => setCode(e.target.value)} className="h-9" />
            <Button type="submit" variant="outline" className="h-9" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Turn off
            </Button>
          </div>
        </form>
      ) : setup ? (
        <form onSubmit={enable} className="space-y-3">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            {/* Server-generated SVG (qrcode library) of our own otpauth:// URI */}
            <div className="size-44 shrink-0 rounded-xl bg-white p-2" aria-label="QR code for your authenticator app" role="img" dangerouslySetInnerHTML={{ __html: setup.qrSvg }} />
            <div className="space-y-2 text-sm">
              <p>Scan with Google Authenticator, 1Password, Authy or similar. Or enter this key manually:</p>
              <code className="block rounded-lg border bg-muted/50 px-2 py-1.5 font-mono text-xs break-all" data-testid="mfa-secret">
                {setup.secret}
              </code>
            </div>
          </div>
          <div className="flex gap-2">
            <Input inputMode="numeric" autoComplete="one-time-code" required maxLength={6} placeholder="6-digit code" aria-label="Code from your app" value={code} onChange={(e) => setCode(e.target.value)} className="h-9 font-mono" data-testid="mfa-enable-code" />
            <Button type="submit" className="h-9" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Turn on
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" className="h-9" onClick={start} disabled={busy} data-testid="mfa-setup">
          {busy && <Loader2 className="animate-spin" />} Set up two-factor authentication
        </Button>
      )}
    </section>
  );
}

export function ChangeEmail({ current }: { current: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await apiJson("/api/auth/change-email", "POST", { email, password });
    setBusy(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not start the change");
    setSentTo(email);
    setPassword("");
  }
  return (
    <section className="rounded-2xl border bg-card p-4">
      <h2 className="font-medium">Sign-in email</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        Currently <b className="font-medium text-foreground">{current}</b>. The change takes effect once you confirm the new address.
      </p>
      {sentTo ? (
        <p className="rounded-xl bg-muted px-3 py-2 text-sm" data-testid="email-change-sent">
          Check {sentTo} for a confirmation link.
        </p>
      ) : (
        <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input type="email" required placeholder="New email" aria-label="New email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-9" />
          <Input type="password" required placeholder="Current password" aria-label="Current password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-9" />
          <Button type="submit" className="h-9" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Change
          </Button>
        </form>
      )}
    </section>
  );
}

export function DataControls() {
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  async function del() {
    setDeleting(true);
    const r = await apiJson("/api/auth/account", "DELETE", { password });
    setDeleting(false);
    if (!r.ok) return toast.error(r.data.error ?? "Could not delete account");
    window.location.replace("/");
  }
  return (
    <>
      <section className="rounded-2xl border bg-card p-4">
        <h2 className="font-medium">Your data</h2>
        <p className="mb-3 text-xs text-muted-foreground">Download everything PingLoop stores about your account.</p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/account/export" className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium" data-testid="export-json">
            <Download className="size-4" /> Export all data (JSON)
          </a>
          <a href="/api/messages/export.csv" className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium">
            <Download className="size-4" /> Message history (CSV)
          </a>
        </div>
      </section>
      <section className="rounded-2xl border border-destructive/30 bg-card p-4">
        <h2 className="font-medium text-destructive">Delete account</h2>
        <p className="mb-3 text-xs text-muted-foreground">Stops every loop immediately and permanently deletes your contacts, messages and settings.</p>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" className="h-9" data-testid="delete-account">
              <Trash2 /> Delete my account
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your PingLoop account?</AlertDialogTitle>
              <AlertDialogDescription>This can&apos;t be undone. Enter your password to confirm.</AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="del-pw">Password</Label>
              <Input id="del-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep account</AlertDialogCancel>
              <Button onClick={del} disabled={!password || deleting} className="bg-destructive text-white hover:bg-destructive/90" data-testid="confirm-delete-account">
                {deleting && <Loader2 className="animate-spin" />} Delete forever
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    </>
  );
}
