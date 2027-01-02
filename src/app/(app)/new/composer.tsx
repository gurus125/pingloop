"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AttachmentPicker } from "@/components/app/attachment-picker";
import { useT } from "@/i18n/client";
import type { AttachmentMeta } from "@shared/types";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Mail, MessageCircle, Loader2, Check, ChevronDown, FlaskConical, Send, UserRound, Clock, Flag, Repeat, CalendarX2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { projectSchedule, humanInterval } from "@shared/schedule";
import { VARIABLES, renderVariables, hasUnknownVariables } from "@shared/template";
import { BookmarkPlus, Braces } from "lucide-react";
import { smartDate } from "@/lib/format";
import { ContactAvatar, ChannelIcon } from "@/components/app/badges";
import type { Channel, Priority } from "@shared/types";

interface ContactOption {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
}

const CADENCES = [
  { label: "1 hour", minutes: 60 },
  { label: "4 hours", minutes: 240 },
  { label: "1 day", minutes: 1440 },
  { label: "2 days", minutes: 2880 },
  { label: "1 week", minutes: 10080 },
];
const DEADLINES = [
  { label: "None", days: 0 },
  { label: "Tomorrow", days: 1 },
  { label: "3 days", days: 3 },
  { label: "1 week", days: 7 },
  { label: "2 weeks", days: 14 },
];
const PRIORITIES: { value: Priority; label: string; cls: string }[] = [
  { value: "low", label: "Low", cls: "" },
  { value: "normal", label: "Normal", cls: "" },
  { value: "high", label: "High", cls: "data-[on=true]:bg-warning/20 data-[on=true]:text-foreground" },
  { value: "urgent", label: "Urgent", cls: "data-[on=true]:bg-destructive/15 data-[on=true]:text-destructive" },
];

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Chip({ on, onClick, children, className, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; className?: string; testId?: string }) {
  return (
    <button
      type="button"
      data-on={on}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium text-muted-foreground transition active:scale-95",
        "data-[on=true]:border-transparent data-[on=true]:bg-primary data-[on=true]:text-primary-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Section({ icon: Icon, title, children, aside }: { icon: React.ElementType; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          <Icon className="size-3.5" /> {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

interface Prefill {
  channels: Channel[];
  subject: string | null;
  message: string;
  followup: string | null;
  intervalMinutes: number;
  maxAttempts: number;
  priority: Priority;
  stopOnReply: boolean;
  attachment?: AttachmentMeta | null;
}

export function Composer({
  contacts,
  defaults,
  initialContactId,
  mock,
  templates = [],
  prefill,
  sharedText,
  emailSignature,
}: {
  contacts: ContactOption[];
  defaults: { channels: Channel[]; intervalMinutes: number };
  initialContactId?: string;
  mock: { whatsapp: boolean; email: boolean };
  templates?: { id: string; name: string; body: string }[];
  prefill?: Prefill;
  /** Text shared into the app from another Android app (share target). */
  sharedText?: string;
  emailSignature?: string | null;
}) {
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [escalate, setEscalate] = useState(false);
  const [escalateFrom, setEscalateFrom] = useState(2); // message number where email joins
  const router = useRouter();
  const initial = contacts.find((c) => c.id === initialContactId);
  const [contactId, setContactId] = useState<string | null>(initial?.id ?? null);
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [showSuggest, setShowSuggest] = useState(false);
  const [channels, setChannels] = useState<Channel[]>(() => {
    if (prefill) return prefill.channels;
    if (initial) {
      const c: Channel[] = [];
      if (initial.phone) c.push("whatsapp");
      if (initial.email) c.push("email");
      return c.length ? c : defaults.channels;
    }
    return defaults.channels.length ? defaults.channels : ["whatsapp"];
  });
  const startInterval = prefill?.intervalMinutes ?? (defaults.intervalMinutes || 1440);
  const [message, setMessage] = useState(prefill?.message ?? sharedText ?? "");
  const [sameFollowup, setSameFollowup] = useState(false);
  const [followup, setFollowup] = useState(prefill?.followup ?? "");
  const [subject, setSubject] = useState(prefill?.subject ?? "");
  const [interval, setIntervalMin] = useState(startInterval);
  const [customInterval, setCustomInterval] = useState(!CADENCES.some((c) => c.minutes === startInterval));
  const [customValue, setCustomValue] = useState(String(startInterval));
  const [customUnit, setCustomUnit] = useState<"minutes" | "hours" | "days">("minutes");
  const [deadlineDays, setDeadlineDays] = useState<number | "custom">(7);
  const [deadlineCustom, setDeadlineCustom] = useState(() => toLocalInput(new Date(Date.now() + 5 * 86400_000)));
  const [priority, setPriority] = useState<Priority>(prefill?.priority ?? "normal");
  const [maxAttempts, setMaxAttempts] = useState(prefill?.maxAttempts ?? 4);
  const [stopOnReply, setStopOnReply] = useState(prefill?.stopOnReply ?? true);
  const [attachment, setAttachment] = useState<AttachmentMeta | null>(prefill?.attachment ?? null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const [savedTemplates, setSavedTemplates] = useState(templates);
  const [submitted, setSubmitted] = useState(false);

  // Unsaved-changes guard: warn before closing/reloading with a half-written message.
  const dirty = !!(message.trim() || followup.trim()) && !submitted;
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  function insertVariable(key: string) {
    const token = `{{${key}}}`;
    const el = messageRef.current;
    if (!el) return setMessage((m) => m + token);
    const start = el.selectionStart ?? message.length;
    const end = el.selectionEnd ?? message.length;
    const next = message.slice(0, start) + token + message.slice(end);
    setMessage(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function saveTemplate() {
    const name = window.prompt("Template name", message.split(/\s+/).slice(0, 4).join(" "));
    if (!name?.trim()) return;
    const res = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), body: message }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(json.error ?? "Could not save template");
    setSavedTemplates((t) => [...t, json.template].sort((a, b) => a.name.localeCompare(b.name)));
    toast.success("Template saved");
  }
  const [scheduleLater, setScheduleLater] = useState(false);
  const [startAt, setStartAt] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60_000)));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  // One key per compose session: a retried submit (flaky network) can't create a second loop.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { t } = useT();

  const suggestions = useMemo(() => {
    const q = name.trim().toLowerCase();
    if (!q || contactId) return [];
    return contacts.filter((c) => c.name.toLowerCase().includes(q) || c.phone?.includes(q) || c.email?.toLowerCase().includes(q)).slice(0, 5);
  }, [name, contacts, contactId]);

  const effectiveInterval = customInterval
    ? Math.max(1, Math.round(Number(customValue || 0) * (customUnit === "days" ? 1440 : customUnit === "hours" ? 60 : 1)))
    : interval;

  const startDate = scheduleLater && startAt ? new Date(startAt) : new Date();
  const deadline =
    deadlineDays === "custom" ? (deadlineCustom ? new Date(deadlineCustom) : null) : deadlineDays > 0 ? new Date(startDate.getTime() + deadlineDays * 86400_000) : null;

  const timeline = projectSchedule({ maxAttempts, intervalMinutes: effectiveInterval, deadline, attemptsMade: 0 }, startDate, 8);

  function pickContact(c: ContactOption) {
    setContactId(c.id);
    setName(c.name);
    setPhone(c.phone ?? "");
    setEmail(c.email ?? "");
    const ch: Channel[] = [];
    if (c.phone) ch.push("whatsapp");
    if (c.email) ch.push("email");
    if (ch.length) setChannels(ch);
    setShowSuggest(false);
  }

  function toggleChannel(c: Channel | "both") {
    if (c === "both") setChannels(["whatsapp", "email"]);
    else setChannels([c]);
  }
  const channelMode = channels.length === 2 ? "both" : channels[0];
  const anyMock = channels.some((c) => mock[c]);

  async function submit() {
    setErrors({});
    setSubmitting(true);
    try {
      const res = await fetch("/api/followups", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          contactId,
          contactName: name,
          phone: channels.includes("whatsapp") || phone ? phone : null,
          email: channels.includes("email") || email ? email : null,
          channels,
          subject: channels.includes("email") ? subject || null : null,
          initialMessage: message,
          followupMessage: sameFollowup ? null : followup || null,
          intervalMinutes: effectiveInterval,
          deadline: deadline ? deadline.toISOString() : null,
          startAt: scheduleLater ? startDate.toISOString() : null,
          priority,
          maxAttempts,
          stopOnReply,
          escalateAfter: channels.length === 2 && escalate ? Math.min(escalateFrom - 1, maxAttempts - 1) : null,
          attachmentId: attachment?.id ?? null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setErrors(json.fieldErrors);
        toast.error(json.error ?? "Could not start the follow-up");
        if (res.status === 409 && json.details?.followupId) router.push(`/loops/${json.details.followupId}`);
        return;
      }
      setSubmitted(true);
      toast.success(scheduleLater ? "Follow-up scheduled" : "Loop started — first message is on its way", {
        description: anyMock ? "Mock mode: messages are simulated, not delivered." : undefined,
      });
      router.push(`/loops/${json.followup.id}`);
      router.refresh();
    } catch {
      toast.error("Network error — check your connection and try again");
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = name.trim() && message.trim() && channels.length > 0 && !submitting;

  return (
    <div className="flex min-h-dvh flex-col md:min-h-0">
      {/* Top bar (mobile) */}
      <div className="pt-safe sticky top-0 z-20 border-b bg-background/90 backdrop-blur md:hidden"><div className="flex h-12 items-center gap-2 px-2">
        <button onClick={() => router.back()} className="rounded-md p-2" aria-label={t("common.back")}>
          <ArrowLeft className="size-5" />
        </button>
        <span className="font-semibold">{t("composer.title")}</span>
      </div></div>

      <div className="mx-auto w-full max-w-5xl flex-1 px-4 pt-4 pb-40 md:px-8 md:pt-8 md:pb-12">
        <div className="mb-6 hidden md:block">
          <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            ← {t("common.back")}
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t("composer.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("composer.subtitle")}</p>
        </div>

        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-6">
            {/* Recipient */}
            <Section icon={UserRound} title={t("composer.to")}>
              <div className="overflow-visible rounded-2xl border bg-card">
                <div className="relative flex items-center gap-3 border-b px-3">
                  <ContactAvatar name={name || "?"} className="size-8 text-xs" />
                  <input
                    aria-label="Contact name"
                    data-testid="contact-name"
                    placeholder="Contact name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setContactId(null);
                      setShowSuggest(true);
                    }}
                    onFocus={() => setShowSuggest(true)}
                    onBlur={() => setTimeout(() => setShowSuggest(false), 150)}
                    className="h-12 flex-1 bg-transparent text-[15px] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground"
                    autoComplete="off"
                  />
                  {contactId && (
                    <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                      <Check className="size-3" /> Saved contact
                    </span>
                  )}
                  {showSuggest && suggestions.length > 0 && (
                    <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border bg-popover shadow-lg animate-pop">
                      {suggestions.map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => pickContact(c)}
                          className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted"
                        >
                          <ContactAvatar name={c.name} className="size-8 text-xs" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{c.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{[c.phone, c.email].filter(Boolean).join(" · ")}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="grid sm:grid-cols-2 sm:divide-x">
                  <div className="flex items-center gap-2 border-b px-3 sm:border-b-0">
                    <MessageCircle className="size-4 text-[#1fa855]" />
                    <input
                      aria-label="Phone number"
                      data-testid="phone"
                      type="tel"
                      inputMode="tel"
                      placeholder="+91 98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                  <div className="flex items-center gap-2 px-3">
                    <Mail className="size-4 text-info" />
                    <input
                      aria-label="Email address"
                      data-testid="email"
                      type="email"
                      inputMode="email"
                      placeholder="name@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                </div>
              </div>
              {(errors.contactName || errors.phone || errors.email) && (
                <p className="text-sm text-destructive">{errors.contactName || errors.phone || errors.email}</p>
              )}
            </Section>

            {/* Channel */}
            <Section icon={Send} title={t("composer.sendVia")}>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Channel">
                {([
                  { v: "whatsapp", label: "WhatsApp", icon: MessageCircle, color: "text-[#1fa855]" },
                  { v: "email", label: "Email", icon: Mail, color: "text-info" },
                  { v: "both", label: "Both", icon: Repeat, color: "text-primary" },
                ] as const).map((o) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={channelMode === o.v}
                    key={o.v}
                    data-testid={`channel-${o.v}`}
                    onClick={() => toggleChannel(o.v)}
                    className={cn(
                      "flex h-16 flex-col items-center justify-center gap-1 rounded-2xl border bg-card text-sm font-medium transition active:scale-[0.98]",
                      channelMode === o.v && "border-primary bg-primary/5 ring-2 ring-primary/20",
                    )}
                  >
                    <o.icon className={cn("size-5", o.color)} />
                    {o.label}
                  </button>
                ))}
              </div>
              {channelMode === "both" && maxAttempts > 1 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm">
                  <Switch checked={escalate} onCheckedChange={setEscalate} aria-label="Start with WhatsApp only" data-testid="escalate" />
                  <span>Start with WhatsApp only, add email from message</span>
                  <select
                    aria-label="Message number where email joins"
                    disabled={!escalate}
                    value={Math.min(escalateFrom, maxAttempts)}
                    onChange={(e) => setEscalateFrom(Number(e.target.value))}
                    className="h-8 rounded-lg border bg-background px-2 text-sm disabled:opacity-50"
                  >
                    {Array.from({ length: maxAttempts - 1 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n}>
                        #{n}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {anyMock && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FlaskConical className="size-3.5 text-warning" />
                  {channels.filter((c) => mock[c]).map((c) => (c === "whatsapp" ? "WhatsApp" : "Email")).join(" & ")} is in mock mode — messages will be simulated.{" "}
                  <Link href="/settings/integrations" className="underline underline-offset-2">
                    Connect
                  </Link>
                </p>
              )}
            </Section>

            {/* Message */}
            <Section icon={MessageCircle} title={t("composer.message")}>
              <div className="chat-wallpaper space-y-3 rounded-2xl border p-3">
                {channels.includes("email") && (
                  <input
                    aria-label="Email subject"
                    placeholder="Email subject (optional)"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="h-10 w-full rounded-xl border bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-ring/30"
                  />
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                    <Braces className="size-3.5" /> Insert
                  </span>
                  {VARIABLES.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => insertVariable(v.key)}
                      className="h-7 rounded-full border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                      data-testid={`var-${v.key}`}
                    >
                      {v.label}
                    </button>
                  ))}
                  <span className="flex-1" />
                  {savedTemplates.length > 0 && (
                    <select
                      aria-label="Use a saved template"
                      className="h-7 max-w-40 rounded-full border bg-card px-2 text-xs"
                      value=""
                      onChange={(e) => {
                        const t = savedTemplates.find((x) => x.id === e.target.value);
                        if (t) setMessage(t.body);
                      }}
                    >
                      <option value="">Templates…</option>
                      {savedTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {message.trim() && (
                    <button type="button" onClick={saveTemplate} className="flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                      <BookmarkPlus className="size-3.5" /> Save
                    </button>
                  )}
                </div>
                <div className="ml-auto max-w-[92%] rounded-2xl rounded-tr-md bg-bubble-out p-1 text-bubble-out-foreground shadow-sm">
                  <Textarea
                    ref={messageRef}
                    aria-label="Initial message"
                    data-testid="initial-message"
                    placeholder="Hi Rahul, just checking on the signed proposal — could you send it over today?"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={3}
                    className="min-h-20 resize-none border-0 bg-transparent text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
                  />
                  <div className="flex justify-end px-2 pb-1 text-[11px] text-bubble-meta">
                    {message.length}/4096 · first message
                  </div>
                </div>
                {/\{\{/.test(message + followup) && (
                  <p className="ml-auto max-w-[92%] rounded-xl bg-background/70 px-3 py-2 text-xs text-muted-foreground" data-testid="variable-preview">
                    <span className="font-medium text-foreground">Preview for {name.trim() || "your contact"}:</span> {renderVariables(message, { name: name.trim() || "Alex Kumar" })}
                    {hasUnknownVariables(message + " " + followup).length > 0 && (
                      <span className="mt-1 block text-destructive">Unknown: {hasUnknownVariables(message + " " + followup).map((k) => `{{${k}}}`).join(", ")}</span>
                    )}
                  </p>
                )}
                {!sameFollowup && (
                  <div className="ml-auto max-w-[92%] rounded-2xl rounded-tr-md border border-dashed border-primary/40 bg-bubble-out/50 p-1 text-bubble-out-foreground">
                    <Textarea
                      aria-label="Follow-up message"
                      data-testid="followup-message"
                      placeholder="Follow-up message (optional) — e.g. Gentle reminder about the proposal 🙏"
                      value={followup}
                      onChange={(e) => setFollowup(e.target.value)}
                      rows={2}
                      className="min-h-14 resize-none border-0 bg-transparent text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
                    />
                    <div className="flex justify-end px-2 pb-1 text-[11px] text-bubble-meta">repeats on every follow-up</div>
                  </div>
                )}
                <label className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
                  <Switch checked={sameFollowup} onCheckedChange={setSameFollowup} aria-label="Reuse first message for follow-ups" />
                  Reuse first message for follow-ups
                </label>
                <AttachmentPicker value={attachment} onChange={setAttachment} whatsapp={channels.includes("whatsapp")} />
                {attachment && channels.includes("whatsapp") && message.length > 1024 && (
                  <p className="text-right text-xs text-destructive">With an attachment, WhatsApp messages can be up to 1,024 characters.</p>
                )}
              </div>
              {errors.initialMessage && <p className="text-sm text-destructive">{errors.initialMessage}</p>}
              {channels.includes("email") && message.trim() && (
                <div className="rounded-2xl border bg-card">
                  <button type="button" onClick={() => setShowEmailPreview((v) => !v)} className="flex w-full items-center justify-between px-4 py-2.5 text-sm font-medium" data-testid="email-preview-toggle">
                    <span className="flex items-center gap-2">
                      <Mail className="size-4 text-info" /> Email preview
                    </span>
                    <ChevronDown className={cn("size-4 transition", showEmailPreview && "rotate-180")} />
                  </button>
                  {showEmailPreview && (
                    <div className="space-y-2 border-t px-4 py-3 text-sm" data-testid="email-preview">
                      <div className="text-xs text-muted-foreground">
                        To: {name || "Contact"} &lt;{email || "name@company.com"}&gt;
                      </div>
                      <div className="font-medium">{renderVariables(subject || message.split(/\n|(?<=[.!?])\s/)[0].slice(0, 60), { name: name || "Alex Kumar" })}</div>
                      <div className="whitespace-pre-wrap">{renderVariables(message, { name: name || "Alex Kumar" })}</div>
                      {emailSignature && <div className="border-t pt-2 whitespace-pre-wrap text-muted-foreground">-- {"\n"}{emailSignature}</div>}
                      <div className="text-xs text-muted-foreground">Don&apos;t want these follow-ups? Unsubscribe</div>
                    </div>
                  )}
                </div>
              )}
            </Section>

            {/* Cadence */}
            <Section icon={Repeat} title={t("composer.followUpEvery")} aside={<span className="text-xs text-muted-foreground">{humanInterval(effectiveInterval)}</span>}>
              <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
                {CADENCES.map((c) => (
                  <Chip
                    key={c.minutes}
                    testId={`cadence-${c.minutes}`}
                    on={!customInterval && interval === c.minutes}
                    onClick={() => {
                      setCustomInterval(false);
                      setIntervalMin(c.minutes);
                    }}
                  >
                    {c.label}
                  </Chip>
                ))}
                <Chip on={customInterval} onClick={() => setCustomInterval(true)} testId="cadence-custom">
                  Custom
                </Chip>
              </div>
              {customInterval && (
                <div className="flex gap-2 animate-pop">
                  <Input
                    type="number"
                    min={1}
                    aria-label="Custom interval"
                    data-testid="custom-interval"
                    value={customValue}
                    onChange={(e) => setCustomValue(e.target.value)}
                    className="h-10 w-28"
                  />
                  <select
                    aria-label="Interval unit"
                    value={customUnit}
                    onChange={(e) => setCustomUnit(e.target.value as typeof customUnit)}
                    className="h-10 rounded-lg border bg-background px-3 text-sm"
                  >
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                    <option value="days">days</option>
                  </select>
                </div>
              )}
            </Section>

            {/* Deadline */}
            <Section icon={CalendarX2} title={t("composer.deadline")} aside={deadline && <span className="text-xs text-muted-foreground">{smartDate(deadline)}</span>}>
              <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
                {DEADLINES.map((d) => (
                  <Chip key={d.days} on={deadlineDays === d.days} onClick={() => setDeadlineDays(d.days)} testId={`deadline-${d.days}`}>
                    {d.label}
                  </Chip>
                ))}
                <Chip on={deadlineDays === "custom"} onClick={() => setDeadlineDays("custom")}>
                  Pick date
                </Chip>
              </div>
              {deadlineDays === "custom" && (
                <Input type="datetime-local" aria-label="Deadline" value={deadlineCustom} onChange={(e) => setDeadlineCustom(e.target.value)} className="h-10 w-auto animate-pop" />
              )}
              {errors.deadline && <p className="text-sm text-destructive">{errors.deadline}</p>}
            </Section>

            {/* Priority + attempts */}
            <div className="grid gap-6 sm:grid-cols-2">
              <Section icon={Flag} title={t("composer.priority")}>
                <div className="grid grid-cols-4 gap-1 rounded-xl border bg-muted/40 p-1">
                  {PRIORITIES.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      data-on={priority === p.value}
                      onClick={() => setPriority(p.value)}
                      className={cn(
                        "h-8 rounded-lg text-xs font-medium text-muted-foreground transition data-[on=true]:bg-background data-[on=true]:text-foreground data-[on=true]:shadow-sm",
                        p.cls,
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </Section>
              <Section icon={Clock} title={t("composer.maxMessages")}>
                <div className="flex h-10 items-center justify-between rounded-xl border bg-card px-1">
                  <button type="button" aria-label="Fewer" onClick={() => setMaxAttempts((n) => Math.max(1, n - 1))} className="size-8 rounded-lg text-lg hover:bg-muted">
                    −
                  </button>
                  <span className="text-sm font-semibold tabular-nums" data-testid="max-attempts">
                    {maxAttempts} {maxAttempts === 1 ? "message" : "messages"}
                  </span>
                  <button type="button" aria-label="More" onClick={() => setMaxAttempts((n) => Math.min(50, n + 1))} className="size-8 rounded-lg text-lg hover:bg-muted">
                    +
                  </button>
                </div>
              </Section>
            </div>

            {/* Advanced */}
            <div className="rounded-2xl border bg-card">
              <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium">
                {t("composer.moreOptions")}
                <ChevronDown className={cn("size-4 transition", showAdvanced && "rotate-180")} />
              </button>
              {showAdvanced && (
                <div className="space-y-4 border-t px-4 py-4 animate-pop">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <Label htmlFor="schedule-later">Schedule first message</Label>
                      <p className="text-xs text-muted-foreground">Otherwise it goes out right away.</p>
                    </div>
                    <Switch id="schedule-later" checked={scheduleLater} onCheckedChange={setScheduleLater} />
                  </div>
                  {scheduleLater && <Input type="datetime-local" aria-label="Start time" value={startAt} onChange={(e) => setStartAt(e.target.value)} className="h-10 w-auto" />}
                  {errors.startAt && <p className="text-sm text-destructive">{errors.startAt}</p>}
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <Label htmlFor="stop-on-reply">Stop when they reply</Label>
                      <p className="text-xs text-muted-foreground">Marks the loop complete on the first reply.</p>
                    </div>
                    <Switch id="stop-on-reply" checked={stopOnReply} onCheckedChange={setStopOnReply} />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Timeline preview */}
          <aside className="min-w-0 md:sticky md:top-8 md:self-start">
            <div className="rounded-2xl border bg-card p-4">
              <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Your loop</h3>
              <p className="mb-3 text-[11px] text-muted-foreground" suppressHydrationWarning>
                Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Quiet hours (Settings) may shift sends.
              </p>
              <ol className="relative space-y-3 border-l border-dashed border-primary/40 pl-4" data-testid="timeline">
                {timeline.map((t, i) => (
                  <li key={i} className="relative">
                    <span className={cn("absolute top-1.5 -left-[21px] size-2.5 rounded-full ring-4 ring-card", i === 0 ? "bg-primary" : "bg-primary/40")} />
                    <div className="flex items-center gap-1.5 text-sm font-medium">
                      {i === 0 ? (scheduleLater ? smartDate(t) : "Right now") : smartDate(t)}
                      <span className="inline-flex gap-0.5">
                        {(channelMode === "both" && escalate && i + 1 < escalateFrom ? ["whatsapp" as const] : channels).map((c) => (
                          <ChannelIcon key={c} channel={c} className="size-3" />
                        ))}
                      </span>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {i === 0 ? message || "First message" : (sameFollowup ? message : followup || message) || "Follow-up"}
                    </div>
                  </li>
                ))}
                <li className="relative">
                  <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-muted-foreground/40 ring-4 ring-card" />
                  <div className="text-sm text-muted-foreground">
                    {deadline && timeline.length < maxAttempts ? `Stops at deadline · ${smartDate(deadline)}` : "Stops after the last message if no reply"}
                  </div>
                  {stopOnReply && <div className="text-xs text-muted-foreground">…or as soon as they reply</div>}
                </li>
              </ol>
              {deadline && timeline.length < maxAttempts && (
                <p className="mt-3 rounded-lg bg-warning/10 px-2.5 py-2 text-xs text-muted-foreground">
                  Only {timeline.length} of {maxAttempts} messages fit before the deadline.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              data-testid="submit-desktop"
              className="mt-4 hidden h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[15px] font-bold tracking-wide text-primary-foreground shadow-lg shadow-primary/25 transition hover:brightness-105 active:scale-[0.99] disabled:opacity-50 md:flex"
            >
              {submitting ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" strokeWidth={3} />}
              {t("composer.submit")}
            </button>
          </aside>
        </div>
      </div>

      {/* Sticky DONE button (mobile) */}
      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-3 backdrop-blur md:hidden">
        <button
          type="button"
          onClick={submit}
          disabled={!canSubmit}
          data-testid="submit"
          className="mb-3 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[15px] font-bold tracking-wide text-primary-foreground shadow-lg shadow-primary/25 transition active:scale-[0.99] disabled:opacity-50"
        >
          {submitting ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" strokeWidth={3} />}
          {t("composer.submit")}
        </button>
      </div>
    </div>
  );
}
