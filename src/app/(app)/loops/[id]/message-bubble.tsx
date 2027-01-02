"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { ChannelIcon, MessageStatusIcon, messageStatusLabel } from "@/components/app/badges";
import { timeOnly, relative } from "@/lib/format";
import type { AttachmentMeta, Channel, MessageStatus } from "@shared/types";
import { FileText, Paperclip, RotateCw } from "lucide-react";
import { formatBytes } from "@/components/app/attachment-picker";
import { useT } from "@/i18n/client";

interface Props {
  tz?: string;
  message: {
    id: string;
    direction: "outbound" | "inbound";
    channel: Channel;
    kind: string;
    attemptNo: number | null;
    subject: string | null;
    body: string;
    status: MessageStatus;
    isMock: boolean;
    errorMessage: string | null;
    retryCount: number;
    nextRetryAt: string | null;
    at: string;
    attachment?: AttachmentMeta | null;
    attachmentNote?: string | null;
  };
  events: { event: string; at: string; detail: Record<string, unknown> | null }[];
}

/** The file sent with a message: an image preview, or a PDF card that downloads. */
function AttachmentView({ a, out }: { a: AttachmentMeta; out: boolean }) {
  const href = `/api/attachments/${a.id}`;
  if (a.mime_type !== "application/pdf") {
    return (
      <a href={href} target="_blank" rel="noopener" className="block overflow-hidden rounded-xl border bg-card" data-testid="attachment-view">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, authenticated file */}
        <img src={href} alt={a.filename} loading="lazy" className="max-h-56 w-full object-cover" />
      </a>
    );
  }
  return (
    <a
      href={href}
      download={a.filename}
      className={cn("flex items-center gap-2 rounded-xl border bg-card p-2 text-sm", out ? "ml-auto" : "")}
      data-testid="attachment-view"
    >
      <span className="flex size-9 items-center justify-center rounded-lg bg-destructive/10">
        <FileText className="size-4 text-destructive" />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{a.filename}</span>
        <span className="block text-[11px] text-muted-foreground">PDF · {formatBytes(a.size_bytes)}</span>
      </span>
    </a>
  );
}

const EVENT_LABEL: Record<string, string> = {
  sending: "Sending",
  sent: "Accepted by provider",
  simulated: "Simulated (mock mode — not sent)",
  retry_scheduled: "Temporary error — retry scheduled",
  failed: "Failed",
  cancelled: "Cancelled before sending",
  provider_sent: "Provider: sent",
  provider_delivered: "Provider: delivered",
  provider_read: "Provider: read / opened",
  provider_failed: "Provider: failed",
  received: "Received",
  attachment_skipped: "Attachment not sent",
};

export function MessageBubble({ message: m, events, tz }: Props) {
  const [open, setOpen] = useState(false);
  const { t } = useT();
  const out = m.direction === "outbound";
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start")} data-testid={`bubble-${m.direction}`} data-status={m.status}>
      <div className={cn("flex max-w-[85%] flex-col gap-1", out ? "items-end" : "items-start")}>
      {m.attachment && (
        <div className="w-64 max-w-full">
          <AttachmentView a={m.attachment} out={out} />
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "max-w-full rounded-2xl px-3 py-2 text-left text-[15px] shadow-sm transition",
          out ? "rounded-tr-md bg-bubble-out text-bubble-out-foreground" : "rounded-tl-md bg-bubble-in",
          m.status === "failed" && "ring-1 ring-destructive/40",
          m.isMock && "bg-[repeating-linear-gradient(135deg,transparent,transparent_8px,color-mix(in_oklch,var(--warning)_8%,transparent)_8px,color-mix(in_oklch,var(--warning)_8%,transparent)_16px)]",
        )}
      >
        <div className={cn("mb-0.5 flex min-w-0 items-center gap-1.5 text-[11px] font-medium whitespace-nowrap", out ? "text-bubble-meta" : "text-muted-foreground")}>
          <ChannelIcon channel={m.channel} className="size-3 shrink-0" />
          {out ? (m.kind === "initial" ? "First message" : m.kind === "test" ? "Test" : `Follow-up #${(m.attemptNo ?? 2) - 1}`) : "Reply"}
          {m.subject && m.channel === "email" && <span className="min-w-0 truncate font-normal">· {m.subject}</span>}
        </div>
        <div className="break-words whitespace-pre-wrap">{m.body}</div>
        {m.attachmentNote && (
          <div className="mt-1.5 flex gap-1 text-xs text-warning" data-testid="attachment-note">
            <Paperclip className="mt-0.5 size-3 shrink-0" /> {m.attachmentNote}
          </div>
        )}
        {m.status === "failed" && m.errorMessage && <div className="mt-1.5 text-xs text-destructive">{m.errorMessage}</div>}
        {m.status === "queued" && m.retryCount > 0 && m.nextRetryAt && (
          <div className="mt-1.5 flex items-center gap-1 text-xs text-warning">
            <RotateCw className="size-3" /> Retry {m.retryCount} {relative(m.nextRetryAt)} {m.errorMessage ? `· ${m.errorMessage}` : ""}
          </div>
        )}
        <div className={cn("mt-1 flex items-center justify-end gap-1 text-[11px]", out ? "text-bubble-meta" : "text-muted-foreground")}>
          <span>{timeOnly(m.at, tz)}</span>
          {out && <MessageStatusIcon status={m.status} isMock={m.isMock} channel={m.channel} />}
          <span className="hidden sm:inline">{messageStatusLabel(m.status, m.channel, m.isMock, t)}</span>
          {m.isMock && <span className="sm:hidden">Simulated</span>}
        </div>
        {open && events.length > 0 && (
          <ol className={cn("mt-2 space-y-1 border-t border-current/10 pt-2 text-[11px]", out ? "text-bubble-meta" : "text-muted-foreground")}>
            {events.map((e, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>
                  {EVENT_LABEL[e.event] ?? e.event}
                  {typeof e.detail?.error === "string" ? ` — ${e.detail.error}` : ""}
                </span>
                <span className="shrink-0 tabular-nums">{timeOnly(e.at, tz)}</span>
              </li>
            ))}
          </ol>
        )}
      </button>
      </div>
    </div>
  );
}
