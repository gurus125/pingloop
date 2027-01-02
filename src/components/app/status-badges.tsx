"use client";
import { cn } from "@/lib/utils";
import type { FollowupStatus, Priority } from "@shared/types";
import { useT } from "@/i18n/client";
import { followupStatusLabel, priorityLabel } from "./status-labels";

const FOLLOWUP_STYLES: Record<FollowupStatus, { cls: string; dot: string }> = {
  active: { cls: "bg-primary/10 text-primary", dot: "bg-primary" },
  paused: { cls: "bg-warning/15 text-[color-mix(in_oklch,var(--warning),black_25%)] dark:text-warning", dot: "bg-warning" },
  completed: { cls: "bg-success/12 text-success", dot: "bg-success" },
  cancelled: { cls: "bg-muted text-muted-foreground", dot: "bg-muted-foreground" },
  expired: { cls: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
  failed: { cls: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
};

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
  const { t } = useT();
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
      {followupStatusLabel(status, reason, attemptsMade, t)}
    </span>
  );
}

const PRIORITY_CLS: Record<Priority, string> = {
  low: "text-muted-foreground",
  normal: "text-muted-foreground",
  high: "text-warning",
  urgent: "text-destructive",
};

export function PriorityFlag({ priority, showNormal = false }: { priority: Priority; showNormal?: boolean }) {
  const { t } = useT();
  if (!showNormal && (priority === "normal" || priority === "low")) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide", PRIORITY_CLS[priority])}>
      {priority === "urgent" ? "!!" : priority === "high" ? "!" : ""} {priorityLabel(priority, t)}
    </span>
  );
}
