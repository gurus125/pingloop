"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { ChannelIcon, MessageStatusIcon, messageStatusLabel } from "@/components/app/badges";
import { timeOnly, relative } from "@/lib/format";
import type { Channel, MessageStatus } from "@shared/types";
import { RotateCw } from "lucide-react";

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
  };
  events: { event: string; at: string; detail: Record<string, unknown> | null }[];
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
};

export function MessageBubble({ message: m, events, tz }: Props) {
  const [open, setOpen] = useState(false);
  const out = m.direction === "outbound";
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start")} data-testid={`bubble-${m.direction}`} data-status={m.status}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 text-left text-[15px] shadow-sm transition animate-pop",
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
        {m.status === "failed" && m.errorMessage && <div className="mt-1.5 text-xs text-destructive">{m.errorMessage}</div>}
        {m.status === "queued" && m.retryCount > 0 && m.nextRetryAt && (
          <div className="mt-1.5 flex items-center gap-1 text-xs text-warning">
            <RotateCw className="size-3" /> Retry {m.retryCount} {relative(m.nextRetryAt)} {m.errorMessage ? `· ${m.errorMessage}` : ""}
          </div>
        )}
        <div className={cn("mt-1 flex items-center justify-end gap-1 text-[11px]", out ? "text-bubble-meta" : "text-muted-foreground")}>
          <span>{timeOnly(m.at, tz)}</span>
          {out && <MessageStatusIcon status={m.status} isMock={m.isMock} channel={m.channel} />}
          <span className="hidden sm:inline">{messageStatusLabel(m.status, m.channel, m.isMock)}</span>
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
  );
}
