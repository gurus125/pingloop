import { cn } from "@/lib/utils";
import { Mail, MessageCircle, Check, CheckCheck, Clock, AlertCircle, FlaskConical, ArrowDownLeft, Loader2 } from "lucide-react";
import type { Channel, MessageStatus } from "@shared/types";
import { initials } from "@/lib/format";

// Status labels are translated: pure functions take a translator (English by default);
// the badge components read the active language themselves.
export { followupStatusLabel, messageStatusLabel, priorityLabel } from "./status-labels";
export { FollowupStatusBadge, PriorityFlag } from "./status-badges";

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



const AVATAR_COLORS = [
  "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  "bg-sky-500/15 text-sky-800 dark:text-sky-300",
  "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  "bg-violet-500/15 text-violet-800 dark:text-violet-300",
  "bg-teal-500/15 text-teal-800 dark:text-teal-300",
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
