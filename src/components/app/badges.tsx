import { cn } from "@/lib/utils";
import { Mail, MessageCircle, Check, CheckCheck, Clock, AlertCircle, FlaskConical, ArrowDownLeft, Loader2 } from "lucide-react";
import type { Channel, FollowupStatus, MessageStatus, Priority } from "@shared/types";
import { initials } from "@/lib/format";

export function ChannelIcon({ channel, className }: { channel: Channel; className?: string }) {
  return channel === "whatsapp" ? (
    <MessageCircle className={cn("size-3.5 text-[#1fa855]", className)} aria-label="WhatsApp" />
  ) : (
    <Mail className={cn("size-3.5 text-info", className)} aria-label="Email" />
  );
}

export function ChannelPills({ channels }: { channels: Channel[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {channels.map((c) => (
        <span key={c} className="inline-flex size-5 items-center justify-center rounded-full bg-muted">
          <ChannelIcon channel={c} className="size-3" />
        </span>
      ))}
    </span>
  );
}

const FOLLOWUP_STYLES: Record<FollowupStatus, { label: string; cls: string; dot: string }> = {
  active: { label: "Active", cls: "bg-primary/10 text-primary", dot: "bg-primary" },
  paused: { label: "Paused", cls: "bg-warning/15 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning", dot: "bg-warning" },
  completed: { label: "Completed", cls: "bg-success/12 text-success", dot: "bg-success" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground", dot: "bg-muted-foreground" },
  expired: { label: "No reply", cls: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
  failed: { label: "Failed", cls: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
};

export function followupStatusLabel(status: FollowupStatus, reason?: string | null, attemptsMade = 1): string {
  if (status === "active" && attemptsMade === 0) return "Scheduled";
  if (status === "completed" && reason === "replied") return "Replied";
  if (status === "expired" && reason === "deadline") return "Overdue";
  return FOLLOWUP_STYLES[status].label;
}

export function FollowupStatusBadge({
  status,
  reason,
  attemptsMade = 1,
  className,
}: {
  status: FollowupStatus;
  reason?: string | null;
  attemptsMade?: number;
  className?: string;
}) {
  const s = FOLLOWUP_STYLES[status];
  const scheduled = status === "active" && attemptsMade === 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        scheduled ? "bg-info/12 text-info" : s.cls,
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", scheduled ? "bg-info" : s.dot, status === "active" && !scheduled && "animate-pulse")} />
      {followupStatusLabel(status, reason, attemptsMade)}
    </span>
  );
}

export function MessageStatusIcon({ status, isMock, channel }: { status: MessageStatus; isMock?: boolean; channel?: Channel }) {
  if (isMock || status === "simulated") return <FlaskConical className="size-3.5 text-warning" aria-label="Simulated (mock mode)" />;
  switch (status) {
    case "queued":
      return <Clock className="size-3.5 opacity-60" aria-label="Queued" />;
    case "sending":
      return <Loader2 className="size-3.5 animate-spin opacity-60" aria-label="Sending" />;
    case "sent":
      return <Check className="size-3.5 opacity-70" aria-label="Sent" />;
    case "delivered":
      return <CheckCheck className="size-3.5 opacity-70" aria-label="Delivered" />;
    case "read":
      return <CheckCheck className="size-3.5 text-info" aria-label={channel === "email" ? "Opened" : "Read"} />;
    case "failed":
      return <AlertCircle className="size-3.5 text-destructive" aria-label="Failed" />;
    case "received":
      return <ArrowDownLeft className="size-3.5 text-primary" aria-label="Received" />;
  }
}

export function messageStatusLabel(status: MessageStatus, channel?: Channel, isMock?: boolean): string {
  if (isMock && status !== "received") return "Simulated — not sent";
  if (isMock && status === "received") return "Simulated reply";
  return {
    queued: "Queued",
    sending: "Sending…",
    sent: channel === "email" ? "Accepted by mail server" : "Sent",
    delivered: "Delivered",
    read: channel === "email" ? "Opened" : "Read",
    failed: "Failed",
    simulated: "Simulated — not sent",
    received: "Received",
  }[status];
}

const PRIORITY: Record<Priority, { label: string; cls: string }> = {
  low: { label: "Low", cls: "text-muted-foreground" },
  normal: { label: "Normal", cls: "text-muted-foreground" },
  high: { label: "High", cls: "text-warning" },
  urgent: { label: "Urgent", cls: "text-destructive" },
};

export function PriorityFlag({ priority, showNormal = false }: { priority: Priority; showNormal?: boolean }) {
  if (!showNormal && (priority === "normal" || priority === "low")) return null;
  const p = PRIORITY[priority];
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide", p.cls)}>
      {priority === "urgent" ? "!!" : priority === "high" ? "!" : ""} {p.label}
    </span>
  );
}

const AVATAR_COLORS = [
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-teal-500/15 text-teal-700 dark:text-teal-300",
];

export function ContactAvatar({ name, className }: { name: string | null; className?: string }) {
  const n = name ?? "?";
  let h = 0;
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
  return (
    <span
      className={cn(
        "inline-flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
        AVATAR_COLORS[h % AVATAR_COLORS.length],
        className,
      )}
    >
      {initials(n)}
    </span>
  );
}

export function MockBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-[color-mix(in_oklch,var(--warning),black_40%)] dark:text-warning", className)}>
      <FlaskConical className="size-3" /> Mock mode
    </span>
  );
}
