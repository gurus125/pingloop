import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { api, requireUser } from "@/lib/api";
import { projectSchedule, bodyForAttempt } from "@shared/schedule";
import { renderVariables } from "@shared/template";
import type { FollowupWithContact } from "@shared/types";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { ChannelPills, ContactAvatar, PriorityFlag } from "@/components/app/badges";
import { ListCard } from "@/components/app/followup-row";
import { dayLabel, timeOnly } from "@/lib/format";

export const metadata: Metadata = { title: "Schedule" };

const HORIZON_DAYS = 14;

function horizonMs(days: number) {
  return new Date().getTime() + days * 86400_000;
}

export default async function SchedulePage() {
  const [{ profile }, { items }] = await Promise.all([requireUser(), api<{ items: FollowupWithContact[] }>("/api/followups?filter=all&limit=500")]);
  const tz = profile.timezone;
  const horizon = horizonMs(HORIZON_DAYS);

  // Every projected send (not just the next one) for active loops within the horizon.
  const sends = items
    .filter((f) => f.status === "active" && f.next_run_at)
    .flatMap((f) =>
      projectSchedule({ maxAttempts: f.max_attempts, intervalMinutes: f.interval_minutes, deadline: f.deadline, attemptsMade: f.attempts_made }, f.next_run_at, 20)
        .filter((t) => t.getTime() <= horizon)
        .map((t, i) => ({ f, at: t, attemptNo: f.attempts_made + 1 + i })),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  const groups: { day: string; items: typeof sends }[] = [];
  for (const s of sends) {
    const d = dayLabel(s.at, tz);
    const last = groups.at(-1);
    if (last && last.day === d) last.items.push(s);
    else groups.push({ day: d, items: [s] });
  }

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader title="Schedule" description={`Every message PingLoop will send in the next ${HORIZON_DAYS} days (${tz}). Quiet hours may shift exact times.`} />
      {groups.length ? (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="mb-2 text-sm font-semibold" data-testid="schedule-day">
                {g.day} <span className="font-normal text-muted-foreground">· {g.items.length}</span>
              </h2>
              <ListCard>
                {g.items.map((s) => (
                  <Link key={`${s.f.id}-${s.attemptNo}`} href={`/loops/${s.f.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50" data-testid="schedule-item">
                    <span className="w-12 shrink-0 text-sm font-medium tabular-nums">{timeOnly(s.at, tz)}</span>
                    <ContactAvatar name={s.f.contact_name} className="size-8 text-xs" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{s.f.contact_name}</span>
                        <PriorityFlag priority={s.f.priority} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {s.attemptNo === 1 ? "First message" : `Follow-up #${s.attemptNo - 1}`} · {renderVariables(bodyForAttempt(s.f.initial_message, s.f.followup_message, s.attemptNo), { name: s.f.contact_name })}
                      </p>
                    </div>
                    <ChannelPills channels={s.f.channels} />
                  </Link>
                ))}
              </ListCard>
            </section>
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-14 text-center">
          <CalendarDays className="mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">Nothing scheduled in the next {HORIZON_DAYS} days.</p>
        </div>
      )}
    </PageContainer>
  );
}
