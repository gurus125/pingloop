"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, Loader2, MessageCircle, Mail, CheckCircle2, AlertCircle, FlaskConical, Radio, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { relative } from "@/lib/format";

interface Common {
  mode: "mock" | "live";
  hasSecret: boolean;
  status: "unverified" | "ok" | "error";
  lastError: string | null;
  lastVerifiedAt: string | null;
}

/** Saving new credentials requires the account password (server-enforced, SEC-08). */
function ConfirmPassword({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1.5 rounded-xl border border-warning/40 bg-warning/5 p-3">
      <Label htmlFor={id}>Confirm with your PingLoop password</Label>
      <Input id={id} type="password" autoComplete="current-password" value={value} onChange={(e) => onChange(e.target.value)} data-testid="confirm-password" />
      <p className="text-[11px] text-muted-foreground">Required whenever you save new credentials.</p>
    </div>
  );
}

function ModeSwitch({ mode, onChange }: { mode: "mock" | "live"; onChange: (m: "mock" | "live") => void }) {
  return (
    <div className="inline-flex rounded-xl border bg-muted/50 p-0.5" role="radiogroup" aria-label="Mode">
      {(["mock", "live"] as const).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          data-testid={`mode-${m}`}
          onClick={() => onChange(m)}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-muted-foreground transition",
            mode === m && (m === "live" ? "bg-primary text-primary-foreground shadow-sm" : "bg-background text-foreground shadow-sm"),
          )}
        >
          {m === "mock" ? <FlaskConical className="size-3.5" /> : <Radio className="size-3.5" />}
          {m === "mock" ? "Mock" : "Live"}
        </button>
      ))}
    </div>
  );
}

function StatusLine({ c }: { c: Common }) {
  if (c.mode === "mock")
    return (
      <p className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs text-muted-foreground">
        <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-warning" />
        Mock mode: messages are recorded as “Simulated — not sent”. Nobody receives them, and no delivery status is ever invented.
      </p>
    );
  if (c.status === "ok")
    return (
      <p className="flex items-center gap-2 text-xs text-success">
        <CheckCircle2 className="size-3.5" /> Connected{c.lastVerifiedAt ? ` · verified ${relative(c.lastVerifiedAt)}` : ""}
      </p>
    );
  if (c.status === "error")
    return (
      <p className="flex items-start gap-2 text-xs text-destructive">
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" /> {c.lastError}
      </p>
    );
  return <p className="text-xs text-muted-foreground">Not verified yet — save, then press “Test connection”.</p>;
}

function CopyField({ label, value, ok, okText, missingText }: { label: string; value: string; ok?: boolean; okText?: string; missingText?: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium">{label}</span>
        {ok !== undefined && <span className={ok ? "text-success" : "text-warning"}>{ok ? okText : missingText}</span>}
      </div>
      <div className="flex gap-1.5">
        <code className="flex-1 truncate rounded-lg border bg-muted/50 px-2.5 py-2 font-mono text-[11px]">{value}</code>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8 shrink-0"
          aria-label={`Copy ${label}`}
          onClick={() => {
            navigator.clipboard?.writeText(value);
            toast.success("Copied");
          }}
        >
          <Copy />
        </Button>
      </div>
    </div>
  );
}

interface WaTemplateOption {
  name: string;
  language: string;
  category: string;
  bodyText: string;
  bodyParams: number;
}

function TemplatePicker({ enabled, onPick }: { enabled: boolean; onPick: (t: WaTemplateOption) => void }) {
  const [items, setItems] = useState<WaTemplateOption[] | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    const res = await fetch("/api/integrations/whatsapp/templates");
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return toast.error(json.error ?? "Could not load templates");
    setItems(json.items);
    if (!json.items.length) toast.info("No approved templates found in this WhatsApp Business Account yet.");
  }
  if (!enabled) return <p className="text-[11px] text-muted-foreground">Save live credentials with your Business Account ID to pick from your approved templates.</p>;
  return items ? (
    <select
      aria-label="Approved templates"
      className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
      defaultValue=""
      onChange={(e) => {
        const t = items.find((x) => `${x.name}|${x.language}` === e.target.value);
        if (t) onPick(t);
      }}
    >
      <option value="">Choose an approved template…</option>
      {items.map((t) => (
        <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
          {t.name} ({t.language}) — {t.bodyText.slice(0, 60)}
        </option>
      ))}
    </select>
  ) : (
    <Button type="button" variant="outline" className="h-8" onClick={load} disabled={busy}>
      {busy && <Loader2 className="animate-spin" />} Load approved templates
    </Button>
  );
}

function TestBox({ type, disabled }: { type: "whatsapp" | "email"; disabled?: boolean }) {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<null | "verify" | "send">(null);
  async function run(send: boolean) {
    setBusy(send ? "send" : "verify");
    const res = await fetch(`/api/integrations/${type}/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(send ? { to } : {}),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    router.refresh();
    if (json.mode === "mock") return toast.info(json.note);
    if (!res.ok || !json.ok) return toast.error(json.error ?? "Test failed");
    const d = json.details as { qualityRating?: string; messagingLimit?: string; verifiedName?: string } | undefined;
    const extra = d && (d.qualityRating || d.messagingLimit) ? ` · ${[d.verifiedName, d.qualityRating && `quality ${d.qualityRating}`, d.messagingLimit && `limit ${d.messagingLimit}`].filter(Boolean).join(" · ")}` : "";
    toast.success(send ? "Test message accepted by the provider — check the recipient" : `Credentials verified${extra}`);
  }
  return (
    <div className="space-y-2 rounded-xl border border-dashed p-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-9" onClick={() => run(false)} disabled={disabled || !!busy} data-testid={`test-${type}`}>
          {busy === "verify" && <Loader2 className="animate-spin" />} Test connection
        </Button>
        <Input
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder={type === "whatsapp" ? "+91 98765 43210" : "you@example.com"}
          aria-label="Test recipient"
          className="h-9 min-w-40 flex-1"
        />
        <Button type="button" className="h-9" onClick={() => run(true)} disabled={disabled || !!busy || !to}>
          {busy === "send" && <Loader2 className="animate-spin" />} Send test
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">Saves nothing. Test sends appear in Message history.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function WhatsAppForm({
  initial,
  webhook,
}: {
  initial: Common & { config: Record<string, string | boolean> };
  webhook: { url: string; verifyTokenSet: boolean; appSecretSet: boolean; apiVersion: string };
}) {
  const router = useRouter();
  const c = initial.config;
  const [mode, setMode] = useState(initial.mode);
  const [phoneNumberId, setPhoneNumberId] = useState(String(c.phoneNumberId ?? ""));
  const [businessAccountId, setBusinessAccountId] = useState(String(c.businessAccountId ?? ""));
  const [displayPhone, setDisplayPhone] = useState(String(c.displayPhone ?? ""));
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [waPassword, setWaPassword] = useState("");
  const [useTemplate, setUseTemplate] = useState(Boolean(c.useTemplate));
  const [templateName, setTemplateName] = useState(String(c.templateName ?? ""));
  const [templateLanguage, setTemplateLanguage] = useState(String(c.templateLanguage ?? "en"));
  const [templateHasBodyParam, setTemplateHasBodyParam] = useState(c.templateHasBodyParam !== false);
  const [templateParams, setTemplateParams] = useState<"message" | "name_message">((c.templateParams as "message" | "name_message") ?? "message");
  const [mediaTemplateImage, setMediaTemplateImage] = useState(String(c.mediaTemplateImage ?? ""));
  const [mediaTemplateDocument, setMediaTemplateDocument] = useState(String(c.mediaTemplateDocument ?? ""));
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/integrations/whatsapp", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        phoneNumberId,
        businessAccountId,
        displayPhone,
        accessToken: accessToken || undefined,
        appSecret: appSecret || undefined,
        currentPassword: accessToken || appSecret ? waPassword : undefined,
        useTemplate,
        templateName,
        templateLanguage,
        templateHasBodyParam,
        templateParams,
        mediaTemplateImage,
        mediaTemplateDocument,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return toast.error(json.error ?? "Could not save");
    setAccessToken("");
    setAppSecret("");
    setWaPassword("");
    toast.success(mode === "live" ? "WhatsApp saved — now test the connection" : "WhatsApp set to mock mode");
    router.refresh();
  }

  return (
    <form onSubmit={save} className="rounded-2xl border bg-card" data-testid="whatsapp-card">
      <div className="flex items-center gap-3 border-b p-4">
        <span className="flex size-10 items-center justify-center rounded-xl bg-[#1fa855]/12">
          <MessageCircle className="size-5 text-[#1fa855]" />
        </span>
        <div className="flex-1">
          <h2 className="font-semibold">WhatsApp</h2>
          <p className="text-xs text-muted-foreground">Official Meta WhatsApp Business Cloud API</p>
        </div>
        <ModeSwitch mode={mode} onChange={setMode} />
      </div>
      <div className="space-y-4 p-4">
        <StatusLine c={{ ...initial, mode }} />
        {mode === "live" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wa-pnid">Phone number ID</Label>
                <Input id="wa-pnid" inputMode="numeric" value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} placeholder="e.g. 106540352242922" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-waba">WhatsApp Business Account ID</Label>
                <Input id="wa-waba" inputMode="numeric" value={businessAccountId} onChange={(e) => setBusinessAccountId(e.target.value)} placeholder="optional" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wa-token">Access token</Label>
              <Input
                id="wa-token"
                type="password"
                autoComplete="off"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder={initial.hasSecret ? "•••••••• stored (leave blank to keep)" : "Permanent System User token (EAA…)"}
              />
              <p className="text-[11px] text-muted-foreground">Encrypted at rest (AES-256-GCM). Never sent back to the browser.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wa-display">Display number</Label>
                <Input id="wa-display" value={displayPhone} onChange={(e) => setDisplayPhone(e.target.value)} placeholder="+91 …" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-secret">App secret (for webhook signatures)</Label>
                <Input id="wa-secret" type="password" autoComplete="off" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={webhook.appSecretSet ? "Set on server" : "optional"} />
              </div>
            </div>
            <div className="space-y-3 rounded-xl bg-muted/40 p-3">
              <div>
                <span className="block text-sm font-medium">Approved template</span>
                <span className="block text-xs text-muted-foreground">
                  WhatsApp only allows free-form text within 24 hours of the contact&apos;s last message. With a template set, PingLoop switches to it automatically
                  outside that window — your message fills the template&apos;s {"{{1}}"} variable.
                </span>
              </div>
              <TemplatePicker
                enabled={initial.mode === "live" && initial.hasSecret && !!businessAccountId}
                onPick={(t) => {
                  setTemplateName(t.name);
                  setTemplateLanguage(t.language);
                  setTemplateHasBodyParam(t.bodyParams > 0);
                  setTemplateParams(t.bodyParams >= 2 ? "name_message" : "message");
                }}
              />
              <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
                <Input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Template name, e.g. follow_up_reminder" aria-label="Template name" />
                <Input value={templateLanguage} onChange={(e) => setTemplateLanguage(e.target.value)} placeholder="en_US" aria-label="Template language" />
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={templateHasBodyParam} onCheckedChange={setTemplateHasBodyParam} />
                Template body has variables
              </label>
              {templateHasBodyParam && (
                <select
                  aria-label="Template variables"
                  value={templateParams}
                  onChange={(e) => setTemplateParams(e.target.value as "message" | "name_message")}
                  className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
                >
                  <option value="message">{"{{1}}"} = your message</option>
                  <option value="name_message">{"{{1}}"} = contact first name, {"{{2}}"} = your message</option>
                </select>
              )}
              <div className="space-y-2 border-t pt-3">
                <p className="text-xs text-muted-foreground">
                  Optional: templates with an <strong>Image</strong> or <strong>Document</strong> header let attachments reach contacts outside the 24-hour window.
                  They use the same language and variables as above.
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={mediaTemplateImage} onChange={(e) => setMediaTemplateImage(e.target.value)} placeholder="Image-header template name" aria-label="Image-header template name" data-testid="wa-media-template-image" />
                  <Input value={mediaTemplateDocument} onChange={(e) => setMediaTemplateDocument(e.target.value)} placeholder="Document-header template name" aria-label="Document-header template name" data-testid="wa-media-template-document" />
                </div>
              </div>
              <label className="flex items-center justify-between gap-4 border-t pt-3">
                <span className="text-xs text-muted-foreground">Always send as template (even inside the 24-hour window)</span>
                <Switch checked={useTemplate} onCheckedChange={setUseTemplate} aria-label="Always send as template" />
              </label>
            </div>
          </>
        )}
        <div className="space-y-3 rounded-xl border p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Webhook (delivery receipts & replies)</h3>
            <a href="https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              Meta guide <ExternalLink className="size-3" />
            </a>
          </div>
          <CopyField label="Callback URL" value={webhook.url} />
          <CopyField label="Verify token" value="WHATSAPP_WEBHOOK_VERIFY_TOKEN (server env)" ok={webhook.verifyTokenSet} okText="configured" missingText="not set on server" />
          <p className="text-[11px] text-muted-foreground">Subscribe the app to the <b>messages</b> field. Graph API {webhook.apiVersion}. Signatures are verified with the app secret.</p>
        </div>
        {(accessToken || appSecret) && <ConfirmPassword value={waPassword} onChange={setWaPassword} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="submit" disabled={saving} className="h-9" data-testid="save-whatsapp">
            {saving && <Loader2 className="animate-spin" />} Save
          </Button>
        </div>
        <TestBox type="whatsapp" />
      </div>
    </form>
  );
}

const IMAP_PRESETS: Record<string, { host: string; port: number }> = {
  "gmail.com": { host: "imap.gmail.com", port: 993 },
  "googlemail.com": { host: "imap.gmail.com", port: 993 },
  "outlook.com": { host: "outlook.office365.com", port: 993 },
  "hotmail.com": { host: "outlook.office365.com", port: 993 },
  "live.com": { host: "outlook.office365.com", port: 993 },
  "yahoo.com": { host: "imap.mail.yahoo.com", port: 993 },
  "zoho.com": { host: "imap.zoho.com", port: 993 },
  "icloud.com": { host: "imap.mail.me.com", port: 993 },
};

type ImapStatus = { last_polled_at: string | null; last_error: string | null; processed_total: number } | null;

function imapLine(s: ImapStatus | undefined, enabled: boolean) {
  if (s?.last_error) return `Last check failed: ${s.last_error}`;
  if (s?.last_polled_at) return `Last checked ${relative(s.last_polled_at)} · ${s.processed_total} repl${s.processed_total === 1 ? "y" : "ies"} found`;
  return enabled ? "Waiting for the first check…" : "Save to start checking";
}

/** Gmail / Outlook connected with OAuth: no passwords, replies read over IMAP automatically. */
function ConnectedMailbox({ initial, imapStatus }: { initial: Common & { config: Record<string, string | number | boolean> }; imapStatus?: ImapStatus }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const c = initial.config;
  const name = c.oauthProvider === "microsoft" ? "Outlook" : "Gmail";
  async function disconnect() {
    if (!confirm(`Disconnect ${name}? Email goes back to mock mode until you connect a mailbox again.`)) return;
    setBusy(true);
    const res = await fetch("/api/integrations/email/oauth/disconnect", { method: "POST" });
    setBusy(false);
    if (!res.ok) return toast.error("Could not disconnect");
    toast.success(`${name} disconnected`);
    router.refresh();
  }
  return (
    <div className="rounded-2xl border bg-card" data-testid="email-card">
      <div className="flex items-center gap-3 border-b p-4">
        <span className="flex size-10 items-center justify-center rounded-xl bg-info/12">
          <Mail className="size-5 text-info" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Email</h2>
          <p className="truncate text-xs text-muted-foreground" data-testid="oauth-connected">
            Connected to {name} as {String(c.fromEmail)}
          </p>
        </div>
        <Button type="button" variant="outline" className="h-9" onClick={disconnect} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Disconnect
        </Button>
      </div>
      <div className="space-y-4 p-4">
        <StatusLine c={initial} />
        <p className="text-xs text-muted-foreground">
          Follow-ups are sent from your own {name} account and replies are picked up from your inbox. {imapLine(imapStatus, true)}.
        </p>
        <TestBox type="email" />
      </div>
    </div>
  );
}

export function EmailForm({
  initial,
  webhook,
  imapStatus,
  oauthMail = { google: false, microsoft: false },
}: {
  initial: Common & { config: Record<string, string | number | boolean> };
  webhook: { inboundUrl: string; inboundSet: boolean; resendUrl: string; resendSet: boolean };
  imapStatus?: ImapStatus;
  oauthMail?: { google: boolean; microsoft: boolean };
}) {
  const router = useRouter();
  const c = initial.config;
  const [mode, setMode] = useState(initial.mode);
  const [provider, setProvider] = useState<"smtp" | "resend">((c.provider as "smtp" | "resend") ?? "smtp");
  const [fromName, setFromName] = useState(String(c.fromName ?? ""));
  const [fromEmail, setFromEmail] = useState(String(c.fromEmail ?? ""));
  const [replyTo, setReplyTo] = useState(String(c.replyTo ?? ""));
  const [smtpHost, setSmtpHost] = useState(String(c.smtpHost ?? ""));
  const [smtpPort, setSmtpPort] = useState(String(c.smtpPort ?? "587"));
  const [smtpSecure, setSmtpSecure] = useState(Boolean(c.smtpSecure));
  const [smtpUser, setSmtpUser] = useState(String(c.smtpUser ?? ""));
  const [smtpPassword, setSmtpPassword] = useState("");
  const [resendApiKey, setResendApiKey] = useState("");
  const [emPassword, setEmPassword] = useState("");
  const [imapEnabled, setImapEnabled] = useState(Boolean(c.imapEnabled));
  const [imapHost, setImapHost] = useState(String(c.imapHost ?? ""));
  const [imapPort, setImapPort] = useState(String(c.imapPort ?? "993"));
  const [imapUser, setImapUser] = useState(String(c.imapUser ?? ""));
  const [imapPassword, setImapPassword] = useState("");
  const [imapTesting, setImapTesting] = useState(false);

  function suggestImap() {
    const domain = (imapUser || smtpUser || fromEmail).split("@")[1]?.toLowerCase();
    const p = domain ? IMAP_PRESETS[domain] : undefined;
    if (p && !imapHost) {
      setImapHost(p.host);
      setImapPort(String(p.port));
    }
  }

  async function testImap() {
    setImapTesting(true);
    const res = await fetch("/api/integrations/email/imap-test", { method: "POST" });
    const json = await res.json().catch(() => ({}));
    setImapTesting(false);
    if (res.ok && json.ok) toast.success(`Connected to the mailbox (${json.messages} messages in the inbox)`);
    else toast.error(json.error ?? "Could not connect to the mailbox");
  }
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/integrations/email", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        provider,
        fromName,
        fromEmail,
        replyTo,
        smtpHost,
        smtpPort: Number(smtpPort) || 587,
        smtpSecure,
        smtpUser,
        smtpPassword: smtpPassword || undefined,
        resendApiKey: resendApiKey || undefined,
        currentPassword: smtpPassword || resendApiKey || imapPassword ? emPassword : undefined,
        imapEnabled,
        imapHost,
        imapPort: Number(imapPort) || 993,
        imapSecure: Number(imapPort) !== 143,
        imapUser,
        imapPassword: imapPassword || undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return toast.error(json.error ?? "Could not save");
    setSmtpPassword("");
    setResendApiKey("");
    setEmPassword("");
    setImapPassword("");
    toast.success(mode === "live" ? "Email saved — now test the connection" : "Email set to mock mode");
    router.refresh();
  }

  if (c.provider === "oauth") return <ConnectedMailbox initial={initial} imapStatus={imapStatus} />;

  return (
    <form onSubmit={save} className="rounded-2xl border bg-card" data-testid="email-card">
      <div className="flex items-center gap-3 border-b p-4">
        <span className="flex size-10 items-center justify-center rounded-xl bg-info/12">
          <Mail className="size-5 text-info" />
        </span>
        <div className="flex-1">
          <h2 className="font-semibold">Email</h2>
          <p className="text-xs text-muted-foreground">Any SMTP server (Gmail, Outlook, SES…) or Resend</p>
        </div>
        <ModeSwitch mode={mode} onChange={setMode} />
      </div>
      <div className="space-y-4 p-4">
        <StatusLine c={{ ...initial, mode }} />
        {mode === "live" && (
          <>
            {(oauthMail.google || oauthMail.microsoft) && (
              <div className="space-y-2 rounded-xl bg-muted/40 p-3">
                <p className="text-sm font-medium">Send from your own mailbox in one tap</p>
                <div className="flex flex-wrap gap-2">
                  {oauthMail.google && (
                    <Button asChild variant="outline" className="h-9">
                      <a href="/api/oauth/google/start?purpose=email" data-testid="connect-gmail">Connect Gmail</a>
                    </Button>
                  )}
                  {oauthMail.microsoft && (
                    <Button asChild variant="outline" className="h-9">
                      <a href="/api/oauth/microsoft/start?purpose=email" data-testid="connect-outlook">Connect Outlook</a>
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">No app password needed, and replies are tracked automatically. Or enter SMTP details below.</p>
              </div>
            )}
            <div className="inline-flex rounded-xl border bg-muted/50 p-0.5">
              {(["smtp", "resend"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProvider(p)}
                  className={cn("h-8 rounded-lg px-3 text-xs font-semibold text-muted-foreground", provider === p && "bg-background text-foreground shadow-sm")}
                >
                  {p === "smtp" ? "SMTP" : "Resend API"}
                </button>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="em-from">From address</Label>
                <Input id="em-from" type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} placeholder="you@yourdomain.com" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="em-name">From name</Label>
                <Input id="em-name" value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="Your name" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="em-reply">Reply-to (optional)</Label>
              <Input id="em-reply" type="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder="Address that receives replies (use your inbound address to track replies)" />
            </div>
            {provider === "smtp" ? (
              <>
                <div className="grid gap-4 sm:grid-cols-[1fr_110px]">
                  <div className="space-y-1.5">
                    <Label htmlFor="em-host">SMTP host</Label>
                    <Input id="em-host" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.gmail.com" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="em-port">Port</Label>
                    <Input id="em-port" inputMode="numeric" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="em-user">Username</Label>
                    <Input id="em-user" autoComplete="off" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="em-pass">Password / app password</Label>
                    <Input id="em-pass" type="password" autoComplete="off" value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} placeholder={initial.hasSecret ? "•••••••• stored" : ""} />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={smtpSecure} onCheckedChange={setSmtpSecure} /> Use TLS from the start (port 465)
                </label>
              </>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="em-resend">Resend API key</Label>
                <Input id="em-resend" type="password" autoComplete="off" value={resendApiKey} onChange={(e) => setResendApiKey(e.target.value)} placeholder={initial.hasSecret ? "•••••••• stored" : "re_…"} />
              </div>
            )}
          </>
        )}
        <div className="space-y-3 rounded-xl border p-3">
          <h3 className="text-sm font-medium">Reply & delivery tracking</h3>
          <CopyField label="Inbound email webhook" value={webhook.inboundUrl} ok={webhook.inboundSet} okText="secret configured" missingText="EMAIL_INBOUND_SECRET not set" />
          <CopyField label="Resend events webhook" value={webhook.resendUrl} ok={webhook.resendSet} okText="signing secret configured" missingText="RESEND_WEBHOOK_SECRET not set" />
          <p className="text-[11px] text-muted-foreground">
            Forward replies from your inbound provider (Postmark, Mailgun, SendGrid, Resend, Cloudflare Email Workers…) to the inbound URL. Replies are matched by the
            thread headers PingLoop sets, or by the sender&apos;s address. SMTP only confirms the server accepted the message; “delivered/opened” needs Resend events.
          </p>
        </div>
        {mode === "live" && (
          <div className="space-y-3 rounded-xl bg-muted/40 p-3" data-testid="imap-section">
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">Check replies in my mailbox (IMAP)</span>
                <span className="block text-xs text-muted-foreground">
                  PingLoop reads new mail every minute and records replies to your follow-ups. Other mail is ignored and never stored.
                </span>
              </span>
              <Switch
                checked={imapEnabled}
                onCheckedChange={(v) => {
                  setImapEnabled(v);
                  if (v) suggestImap();
                }}
                aria-label="Check replies via IMAP"
                data-testid="imap-enabled"
              />
            </label>
            {imapEnabled && (
              <>
                <div className="grid gap-3 sm:grid-cols-[1fr_100px]">
                  <Input value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.gmail.com" aria-label="IMAP host" data-testid="imap-host" />
                  <Input inputMode="numeric" value={imapPort} onChange={(e) => setImapPort(e.target.value)} aria-label="IMAP port" data-testid="imap-port" />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input value={imapUser} onChange={(e) => setImapUser(e.target.value)} placeholder={smtpUser || fromEmail || "Mailbox login"} aria-label="IMAP username" />
                  <Input type="password" autoComplete="off" value={imapPassword} onChange={(e) => setImapPassword(e.target.value)} placeholder="Password (blank = same as SMTP)" aria-label="IMAP password" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" className="h-8" onClick={testImap} disabled={imapTesting || !initial.config.imapEnabled}>
                    {imapTesting && <Loader2 className="animate-spin" />} Test IMAP
                  </Button>
                  <span className="text-[11px] text-muted-foreground">{imapLine(imapStatus, Boolean(initial.config.imapEnabled))}</span>
                </div>
                <p className="text-[11px] text-muted-foreground">Gmail/Outlook: use an app password (2-step verification required).</p>
              </>
            )}
          </div>
        )}
        {(smtpPassword || resendApiKey || imapPassword) && <ConfirmPassword value={emPassword} onChange={setEmPassword} />}
        <Button type="submit" disabled={saving} className="h-9" data-testid="save-email">
          {saving && <Loader2 className="animate-spin" />} Save
        </Button>
        <TestBox type="email" />
      </div>
    </form>
  );
}
