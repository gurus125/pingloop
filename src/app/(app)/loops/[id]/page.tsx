import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarX2, Repeat, Timer, Mail, MessageCircle } from "lucide-react";
import { api, requireUser } from "@/lib/api";
import { projectSchedule, humanInterval, bodyForAttempt } from "@shared/schedule";
import { ContactAvatar, FollowupStatusBadge, PriorityFlag, MockBadge } from "@/components/app/badges";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { dayLabel, relative, smartDate, timeOnly } from "@/lib/format";
import { LoopActions } from "./loop-actions";
import { MessageBubble } from "./message-bubble";
import { SimulateReply } from "./simulate-reply";
import type { Channel, Message, FollowupWithContact, MessageEvent, AttachmentMeta } from "@shared/types";

export const metadata: Metadata = { title: "Loop" };

function isLater(d: Date, ms: number) {
  return d.getTime() - ms > new Date().getTime();
}

const REASONS: Record<string, string> = {
  replied: "They replied — loop complete.",
  manual: "Closed manually.",
  deadline: "The deadline passed without a reply.",
  max_attempts: "All messages were sent without a reply.",
  first_attempt_failed: "The first message could not be sent on any channel. Check the contact details and channel settings.",
  repeated_failures: "Several attempts in a row failed to send. Check your channel settings.",
  opted_out: "The contact replied STOP — they've opted out, so PingLoop won't message them on this channel again.",
  unsubscribed: "The contact unsubscribed from your follow-up emails.",
  bounced: "The email address bounced permanently, so it won't be emailed again.",
};

export default async function LoopPage({ params }: PageProps<"/loops/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [{ profile }, data] = await Promise.all([
    requireUser(),
    api<{ followup: FollowupWithContact; messages: Message[]; events: MessageEvent[]; channelModes: Record<string, string>; attachments: AttachmentMeta[] }>(`/api/followups/${id}`),
  ]);
  const { followup: f, messages, events } = data;
  const tz = profile.timezone;
  const mockChannels = (f.channels as Channel[]).filter((c) => data.channelModes[c] === "mock");

  const upcoming =
    f.status === "active" || f.status === "paused"
      ? projectSchedule(
          { maxAttempts: f.max_attempts, intervalMinutes: f.interval_minutes, deadline: f.deadline, attemptsMade: f.attempts_made },
          f.next_run_at,
          4,
        )
      : [];

  // Group messages by day
  const groups: { day: string; items: Message[] }[] = [];
  for (const m of messages) {
    const label = dayLabel(m.sent_at ?? m.created_at, tz);
    const last = groups[groups.length - 1];
    if (last && last.day === label) last.items.push(m);
    else groups.push({ day: label, items: [m] });
  }
  const progress = Math.min(100, (f.attempts_made / f.max_attempts) * 100);

  return (
    <div className="flex min-h-[calc(100dvh-3rem)] flex-col md:min-h-dvh">
      <AutoRefresh intervalMs={8000} />
      {/* Header */}
      <div className="sticky top-12 z-20 border-b bg-background/90 backdrop-blur md:top-0">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-3 py-2.5 md:px-6">
          <Link href="/loops" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted" aria-label="Back to loops">
            <ArrowLeft className="size-5" />
          </Link>
          <ContactAvatar name={f.contact_name} />
          <div className="min-w-0 flex-1">
            <Link href={`/contacts/${f.contact_id}`} className="block truncate font-semibold hover:underline">
              {f.contact_name}
            </Link>
            <div className="flex items-center gap-2 truncate text-xs text-muted-foreground">
              {f.channels.includes("whatsapp") && f.contact_phone && (
                <span className="inline-flex items-center gap-1">
                  <MessageCircle className="size-3 text-[#1fa855]" />
                  {f.contact_phone}
                </span>
              )}
              {f.channels.includes("email") && f.contact_email && (
                <span className="inline-flex items-center gap-1 truncate">
                  <Mail className="size-3 text-info" />
                  {f.contact_email}
                </span>
              )}
            </div>
          </div>
          <LoopActions
            key={f.status}
            followup={{
              id: f.id,
              status: f.status,
              attemptsMade: f.attempts_made,
              maxAttempts: f.max_attempts,
              intervalMinutes: f.interval_minutes,
              deadline: f.deadline?.toISOString() ?? null,
              priority: f.priority,
              followupMessage: f.followup_message,
              subject: f.subject,
              stopOnReply: f.stop_on_reply,
              hasEmail: f.channels.includes("email"),
            }}
          />
        </div>
      </div>

      {/* Summary */}
      <div className="mx-auto w-full max-w-3xl px-4 pt-4 md:px-6">
        <div className="rounded-2xl border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <FollowupStatusBadge status={f.status} reason={f.status_reason} attemptsMade={f.attempts_made} />
            <PriorityFlag priority={f.priority} />
            {mockChannels.length > 0 && <MockBadge />}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums" data-testid="attempts">
              {f.attempts_made} of {f.max_attempts} sent
            </span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3 text-xs">
            <div>
              <dt className="flex items-center gap-1 text-muted-foreground">
                <Timer className="size-3" /> Next
              </dt>
              <dd className="mt-0.5 font-medium" data-testid="next-run">
                {f.status === "active" && f.next_run_at
                  ? f.attempts_made >= f.max_attempts
                    ? `Closes ${relative(f.next_run_at)}`
                    : relative(f.next_run_at)
                  : f.status === "paused"
                    ? "Paused"
                    : "—"}
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 text-muted-foreground">
                <Repeat className="size-3" /> Cadence
              </dt>
              <dd className="mt-0.5 font-medium">{humanInterval(f.interval_minutes)}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 text-muted-foreground">
                <CalendarX2 className="size-3" /> Deadline
              </dt>
              <dd className="mt-0.5 font-medium">{f.deadline ? smartDate(f.deadline, tz) : "None"}</dd>
            </div>
          </dl>
          {f.escalate_after && f.channels.length > 1 && (
            <p className="mt-3 text-xs text-muted-foreground" data-testid="escalation-note">
              Starts on {f.channels[0] === "whatsapp" ? "WhatsApp" : "email"} only · {f.channels[1] === "email" ? "email" : "WhatsApp"} joins from message #{f.escalate_after + 1}
            </p>
          )}
          {f.status_reason && !["active", "paused"].includes(f.status) && (
            <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="status-reason">
              {REASONS[f.status_reason] ?? f.status_reason}
            </p>
          )}
        </div>
      </div>

      {/* Thread */}
      <div className="mx-auto w-full max-w-3xl flex-1 px-4 py-4 md:px-6">
        <div className="chat-wallpaper min-h-64 space-y-2 rounded-2xl border p-3 md:p-4" data-testid="thread">
          {messages.length === 0 && f.status === "active" && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              First message {f.next_run_at && isLater(f.next_run_at, 60_000) ? `goes out ${smartDate(f.next_run_at, tz)}` : "is being sent…"}
            </p>
          )}
          {groups.map((g) => (
            <div key={g.day} className="space-y-2">
              <div className="flex justify-center py-1">
                <span className="rounded-full bg-background/80 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-sm">{g.day}</span>
              </div>
              {g.items.map((m) => (
                <MessageBubble
                  key={m.id}
                  tz={tz}
                  message={{
                    id: m.id,
                    direction: m.direction,
                    channel: m.channel,
                    kind: m.kind,
                    attemptNo: m.attempt_no,
                    subject: m.subject,
                    body: m.body,
                    status: m.status,
                    isMock: m.is_mock,
                    errorMessage: m.error_message,
                    retryCount: m.retry_count,
                    nextRetryAt: m.next_retry_at?.toISOString() ?? null,
                    at: (m.sent_at ?? m.created_at).toISOString(),
                    attachment: m.attachment_id ? (data.attachments.find((a) => a.id === m.attachment_id) ?? null) : null,
                    attachmentNote: m.attachment_note ?? null,
                  }}
                  events={events
                    .filter((e) => e.message_id === m.id)
                    .map((e) => ({ event: e.event, at: e.created_at.toISOString(), detail: e.detail }))}
                />
              ))}
            </div>
          ))}
          {upcoming.map((t, i) => (
            <div key={t.getTime()} className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-tr-md border border-dashed border-primary/40 bg-background/60 px-3 py-2 text-sm text-muted-foreground">
                <div className="line-clamp-2">{bodyForAttempt(f.initial_message, f.followup_message, f.attempts_made + 1 + i)}</div>
                <div className="mt-1 flex items-center justify-end gap-1 text-[11px]">
                  <Timer className="size-3" /> {f.status === "paused" ? "Paused · " : ""}
                  {smartDate(t, tz)}
                </div>
              </div>
            </div>
          ))}
          {f.status === "active" && f.attempts_made >= f.max_attempts && f.next_run_at && (
            <p className="py-2 text-center text-xs text-muted-foreground">
              All messages sent. Waiting for a reply until {timeOnly(f.next_run_at, tz)} {smartDate(f.next_run_at, tz).startsWith("Today") ? "today" : `(${smartDate(f.next_run_at, tz)})`}.
            </p>
          )}
        </div>
        {mockChannels.length > 0 && (f.status === "active" || f.status === "paused") && messages.some((m) => m.direction === "outbound") && (
          <SimulateReply followupId={f.id} channels={mockChannels} />
        )}
      </div>
    </div>
  );
}
