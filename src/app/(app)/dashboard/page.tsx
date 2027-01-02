import type { Metadata } from "next";
import { getI18n } from "@/i18n/server";
import { PushOptIn } from "@/components/app/push-registrar";
import type { T } from "@/i18n/translate";
import Link from "next/link";
import { ArrowRight, CalendarClock, CheckCircle2, AlertTriangle, Repeat, XCircle, Layers, Plus, FlaskConical, Circle, MessageSquareReply } from "lucide-react";
import { ChannelIcon } from "@/components/app/badges";
import { relative } from "@/lib/format";
import { api, requireUser } from "@/lib/api";
import type { ChannelModes, DashboardStats, FollowupWithContact } from "@shared/types";
import { PageContainer } from "@/components/app/app-shell";
import { FollowupRow, ListCard } from "@/components/app/followup-row";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { cn } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.home") };
}

function greeting(tz: string, t: T) {
  let h = new Date().getUTCHours();
  try {
    h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: tz }).format(new Date()));
  } catch {}
  return t(h < 5 ? "dashboard.greetingLate" : h < 12 ? "dashboard.greetingMorning" : h < 18 ? "dashboard.greetingAfternoon" : "dashboard.greetingEvening");
}

export default async function DashboardPage() {
  const [me, { t, tp }] = await Promise.all([requireUser(), getI18n()]);
  const { profile, stats, upcoming, attention, channelModes, recentReplies, onboarding } = await api<{
    stats: DashboardStats;
    upcoming: FollowupWithContact[];
    attention: FollowupWithContact[];
    channelModes: ChannelModes;
    profile: typeof me.profile;
    recentReplies: { id: string; followup_id: string | null; channel: "whatsapp" | "email"; body: string; is_mock: boolean; at: Date; contact_name: string | null }[];
    onboarding: { emailVerified: boolean; hasLiveChannel: boolean; hasLoop: boolean };
  }>("/api/dashboard");
  const steps = [
    { done: onboarding.emailVerified, label: t("dashboard.confirmEmail"), hint: t("dashboard.confirmEmailHint"), href: "/settings" },
    { done: onboarding.hasLiveChannel, label: t("dashboard.connectChannel"), hint: t("dashboard.connectChannelHint"), href: "/settings/integrations" },
    { done: onboarding.hasLoop, label: t("dashboard.firstLoop"), hint: t("dashboard.firstLoopHint"), href: "/new" },
  ];
  const showOnboarding = steps.some((s) => !s.done);
  const mockChannels = (["whatsapp", "email"] as const).filter((t) => channelModes[t] === "mock");
  const firstName = (profile.full_name ?? me.user.email ?? "").split(/[\s@]/)[0];

  const tiles = [
    { label: t("dashboard.statActive"), value: stats.active, icon: Repeat, href: "/loops?tab=active", tone: "text-primary" },
    { label: t("dashboard.statDueToday"), value: stats.dueToday, icon: CalendarClock, href: "/loops?tab=active", tone: "text-info" },
    { label: t("dashboard.statOverdue"), value: stats.overdue, icon: AlertTriangle, href: "/loops?tab=attention", tone: "text-warning" },
    { label: t("dashboard.statCompleted"), value: stats.completed, icon: CheckCircle2, href: "/loops?tab=completed", tone: "text-success" },
    { label: t("dashboard.statFailed"), value: stats.failedMessages, icon: XCircle, href: "/history?status=failed", tone: "text-destructive" },
    { label: t("dashboard.statTotal"), value: stats.total, icon: Layers, href: "/loops?tab=all", tone: "text-muted-foreground" },
  ];

  return (
    <PageContainer>
      <AutoRefresh />
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{greeting(profile.timezone, t)}{firstName ? `, ${firstName}` : ""}</p>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            {stats.active + stats.scheduled > 0 ? tp("dashboard.running", stats.active + stats.scheduled) : t("dashboard.nothingYet")}
          </h1>
        </div>
        <Link
          href="/new"
          className="hidden h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:brightness-105 md:inline-flex"
        >
          <Plus className="size-4" /> {t("common.newFollowup")}
        </Link>
      </div>

      <PushOptIn />
      {mockChannels.length > 0 && (
        <Link
          href="/settings/integrations"
          className="mb-5 flex items-center gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm transition hover:bg-warning/15"
        >
          <FlaskConical className="size-5 shrink-0 text-warning" />
          <span className="flex-1">
            <span className="font-medium">
              {t("dashboard.mockMode", { channels: mockChannels.map((c) => t(c === "whatsapp" ? "common.whatsapp" : "common.email")).join(` ${t("common.and")} `) })}
            </span>{" "}
            <span className="text-muted-foreground">{t("dashboard.mockHint")}</span>
          </span>
          <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {showOnboarding && (
        <section className="mb-5 rounded-2xl border bg-card p-4" data-testid="onboarding">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("dashboard.getSetUp")}</h2>
            <span className="text-xs text-muted-foreground">
              {t("dashboard.setupProgress", { done: steps.filter((s) => s.done).length, total: steps.length })}
            </span>
          </div>
          <ol className="grid gap-2 sm:grid-cols-3">
            {steps.map((st) => (
              <li key={st.label}>
                <Link href={st.href} className={cn("flex items-start gap-2.5 rounded-xl border p-3 transition hover:bg-muted/40", st.done && "bg-muted/40")}>
                  {st.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                  <span>
                    <span className={cn("block text-sm font-medium", st.done && "line-through")}>{st.label}</span>
                    <span className="block text-xs text-muted-foreground">{st.hint}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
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
            <h2 className="text-sm font-semibold">{t("dashboard.upcoming")}</h2>
            <Link href="/loops" className="text-xs text-muted-foreground hover:text-foreground">
              {t("common.viewAll")}
            </Link>
          </div>
          {upcoming.length ? (
            <ListCard>
              {upcoming.map((f) => (
                <FollowupRow key={f.id} f={f} />
              ))}
            </ListCard>
          ) : (
            <EmptyUpcoming title={t("dashboard.firstLoop")} body={t("dashboard.emptyBody")} cta={t("common.newFollowup")} />
          )}
        </section>
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("dashboard.needsAttention")}</h2>
            <Link href="/loops?tab=attention" className="text-xs text-muted-foreground hover:text-foreground">
              {t("common.viewAll")}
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
              {t("dashboard.allClear")}
            </div>
          )}
          {recentReplies.length > 0 && (
            <div className="mt-6">
              <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
                <MessageSquareReply className="size-4 text-primary" /> {t("dashboard.latestReplies")}
              </h2>
              <ListCard>
                {recentReplies.map((r) => (
                  <Link key={r.id} href={r.followup_id ? `/loops/${r.followup_id}` : "/history?direction=inbound"} className="flex items-start gap-3 px-4 py-3 hover:bg-muted/50" data-testid="recent-reply">
                    <ChannelIcon channel={r.channel} className="mt-1 size-4" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{r.contact_name ?? t("common.unknown")}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground" title={r.at.toLocaleString()}>{relative(r.at)}</span>
                      </div>
                      <p className="line-clamp-2 text-sm text-muted-foreground">
                        {r.is_mock && <span className="mr-1 text-warning">[simulated]</span>}
                        {r.body}
                      </p>
                    </div>
                  </Link>
                ))}
              </ListCard>
            </div>
          )}
          <div className="mt-6 grid grid-cols-3 gap-3 text-center">
            <MiniStat label={t("dashboard.sentToday")} value={stats.sentToday} />
            <MiniStat label={t("dashboard.replies")} value={stats.replied} />
            <MiniStat label={t("dashboard.paused")} value={stats.paused} />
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

function EmptyUpcoming({ title, body, cta }: { title: string; body: string; cta: string }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-10 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Repeat className="size-6" />
      </div>
      <p className="font-medium">{title}</p>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">{body}</p>
      <Link href="/new" className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
        <Plus className="size-4" /> {cta}
      </Link>
    </div>
  );
}
