import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarClock, CheckCircle2, AlertTriangle, Repeat, XCircle, Layers, Plus, FlaskConical } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getDashboardStats, getUpcoming, listFollowups } from "@/lib/data/followups";
import { getProfile } from "@/lib/data/misc";
import { getIntegrations } from "@/lib/channels/integrations";
import { PageContainer } from "@/components/app/app-shell";
import { FollowupRow, ListCard } from "@/components/app/followup-row";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Home" };

function greeting(tz: string) {
  let h = new Date().getUTCHours();
  try {
    h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: tz }).format(new Date()));
  } catch {}
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default async function DashboardPage() {
  const user = await requireUser();
  const profile = await getProfile(user.id);
  const [stats, upcoming, attention, integrations] = await Promise.all([
    getDashboardStats(user.id, profile.timezone),
    getUpcoming(user.id, 6),
    listFollowups(user.id, "attention", { limit: 5 }),
    getIntegrations(user.id),
  ]);
  const mockChannels = (["whatsapp", "email"] as const).filter((t) => {
    const i = integrations.find((x) => x.type === t);
    return !i || i.mode === "mock";
  });
  const firstName = (profile.full_name ?? user.email ?? "").split(/[\s@]/)[0];

  const tiles = [
    { label: "Active", value: stats.active, icon: Repeat, href: "/loops?tab=active", tone: "text-primary" },
    { label: "Due today", value: stats.dueToday, icon: CalendarClock, href: "/loops?tab=active", tone: "text-info" },
    { label: "Overdue", value: stats.overdue, icon: AlertTriangle, href: "/loops?tab=attention", tone: "text-warning" },
    { label: "Completed", value: stats.completed, icon: CheckCircle2, href: "/loops?tab=completed", tone: "text-success" },
    { label: "Failed messages", value: stats.failedMessages, icon: XCircle, href: "/history?status=failed", tone: "text-destructive" },
    { label: "Total loops", value: stats.total, icon: Layers, href: "/loops?tab=all", tone: "text-muted-foreground" },
  ];

  return (
    <PageContainer>
      <AutoRefresh />
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{greeting(profile.timezone)}{firstName ? `, ${firstName}` : ""}</p>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            {stats.active + stats.scheduled > 0 ? (
              <>
                {stats.active + stats.scheduled} loop{stats.active + stats.scheduled === 1 ? "" : "s"} running for you
              </>
            ) : (
              "Nothing to chase yet"
            )}
          </h1>
        </div>
        <Link
          href="/new"
          className="hidden h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:brightness-105 md:inline-flex"
        >
          <Plus className="size-4" /> New follow-up
        </Link>
      </div>

      {mockChannels.length > 0 && (
        <Link
          href="/settings/integrations"
          className="mb-5 flex items-center gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm transition hover:bg-warning/15"
        >
          <FlaskConical className="size-5 shrink-0 text-warning" />
          <span className="flex-1">
            <span className="font-medium">{mockChannels.map((c) => (c === "whatsapp" ? "WhatsApp" : "Email")).join(" & ")} in mock mode.</span>{" "}
            <span className="text-muted-foreground">Messages are simulated, not sent. Connect a channel to go live.</span>
          </span>
          <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="group rounded-2xl border bg-card p-4 transition hover:border-foreground/15 hover:shadow-sm">
            <t.icon className={cn("size-4", t.tone)} />
            <div className="mt-3 text-2xl font-semibold tabular-nums tracking-tight" data-testid={`stat-${t.label.toLowerCase().replace(/\s/g, "-")}`}>
              {t.value}
            </div>
            <div className="text-xs text-muted-foreground">{t.label}</div>
          </Link>
        ))}
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1.4fr_1fr]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Upcoming</h2>
            <Link href="/loops" className="text-xs text-muted-foreground hover:text-foreground">
              View all
            </Link>
          </div>
          {upcoming.length ? (
            <ListCard>
              {upcoming.map((f) => (
                <FollowupRow key={f.id} f={f} />
              ))}
            </ListCard>
          ) : (
            <EmptyUpcoming />
          )}
        </section>
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Needs attention</h2>
            <Link href="/loops?tab=attention" className="text-xs text-muted-foreground hover:text-foreground">
              View all
            </Link>
          </div>
          {attention.length ? (
            <ListCard>
              {attention.map((f) => (
                <FollowupRow key={f.id} f={f} />
              ))}
            </ListCard>
          ) : (
            <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              All clear. Loops that hit their deadline or fail will show up here.
            </div>
          )}
          <div className="mt-6 grid grid-cols-3 gap-3 text-center">
            <MiniStat label="Sent today" value={stats.sentToday} />
            <MiniStat label="Replies" value={stats.replied} />
            <MiniStat label="Paused" value={stats.paused} />
          </div>
        </section>
      </div>
    </PageContainer>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-muted/60 px-2 py-3">
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}

function EmptyUpcoming() {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-10 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Repeat className="size-6" />
      </div>
      <p className="font-medium">Start your first loop</p>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">
        Write the message once. PingLoop sends it and keeps following up until they reply or the deadline hits.
      </p>
      <Link href="/new" className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
        <Plus className="size-4" /> New follow-up
      </Link>
    </div>
  );
}
