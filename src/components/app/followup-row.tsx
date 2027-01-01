import Link from "next/link";
import { ContactAvatar, ChannelPills, FollowupStatusBadge, PriorityFlag } from "./badges";
import { relative } from "@/lib/format";
import type { FollowupWithContact } from "@shared/types";
import { cn } from "@/lib/utils";

export function FollowupRow({ f, className }: { f: FollowupWithContact; className?: string }) {
  const open = f.status === "active" || f.status === "paused";
  const when =
    f.status === "active" && f.next_run_at
      ? f.attempts_made >= f.max_attempts
        ? `Closes ${relative(f.next_run_at)}`
        : f.attempts_made === 0
          ? `Sends ${relative(f.next_run_at)}`
          : `Next ${relative(f.next_run_at)}`
      : f.status === "paused"
        ? "Paused"
        : relative(f.completed_at ?? f.updated_at);
  return (
    <Link
      href={`/loops/${f.id}`}
      className={cn("group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 active:bg-muted", className)}
    >
      <ContactAvatar name={f.contact_name} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{f.contact_name}</span>
          <PriorityFlag priority={f.priority} />
        </div>
        <p className="truncate text-sm text-muted-foreground">{f.initial_message}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <span
          className={cn("text-xs tabular-nums", open ? "text-foreground/80" : "text-muted-foreground")}
          title={(f.status === "active" && f.next_run_at ? f.next_run_at : (f.completed_at ?? f.updated_at)).toLocaleString()}
        >
          {when}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {f.attempts_made}/{f.max_attempts}
          </span>
          <ChannelPills channels={f.channels} />
          <FollowupStatusBadge status={f.status} reason={f.status_reason} attemptsMade={f.attempts_made} />
        </div>
      </div>
    </Link>
  );
}

export function ListCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("divide-y overflow-hidden rounded-2xl border bg-card", className)}>{children}</div>;
}
