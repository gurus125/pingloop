import type { Metadata } from "next";
import { getI18n } from "@/i18n/server";
import type { MessageKey } from "@/i18n/translate";
import Link from "next/link";
import { Suspense } from "react";
import { CalendarDays, Plus, Repeat } from "lucide-react";
import { api } from "@/lib/api";
import type { FollowupWithContact } from "@shared/types";

type FollowupListFilter = "active" | "scheduled" | "paused" | "completed" | "attention" | "all" | "deleted";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { FollowupRow, ListCard } from "@/components/app/followup-row";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SearchInput } from "@/components/app/search-input";
import { cn } from "@/lib/utils";
import { DeletedRow } from "./deleted-row";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("loops.title") };
}

const TABS: { key: FollowupListFilter; label: MessageKey; empty: MessageKey }[] = [
  { key: "active", label: "loops.tabActive", empty: "loops.emptyActive" },
  { key: "scheduled", label: "loops.tabScheduled", empty: "loops.emptyScheduled" },
  { key: "paused", label: "loops.tabPaused", empty: "loops.emptyPaused" },
  { key: "completed", label: "loops.tabCompleted", empty: "loops.emptyCompleted" },
  { key: "attention", label: "loops.tabAttention", empty: "loops.emptyAttention" },
  { key: "all", label: "loops.tabAll", empty: "loops.emptyAll" },
  { key: "deleted", label: "loops.tabDeleted", empty: "loops.emptyDeleted" },
];

export default async function LoopsPage({ searchParams }: PageProps<"/loops">) {
  const [sp, { t: tr }] = await Promise.all([searchParams, getI18n()]);
  const tabKey = (typeof sp.tab === "string" ? sp.tab : "active") as FollowupListFilter;
  const tab = TABS.find((t) => t.key === tabKey) ?? TABS[0];
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const { items } = await api<{ items: FollowupWithContact[] }>(`/api/followups?filter=${tab.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`);

  return (
    <PageContainer>
      <AutoRefresh />
      <PageHeader
        title={tr("loops.title")}
        description={tr("loops.description")}
        action={
          <div className="flex gap-2">
            <Link href="/schedule" className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium">
              <CalendarDays className="size-4" /> {tr("nav.schedule")}
            </Link>
            <Link href="/new" className="hidden h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground md:inline-flex">
              <Plus className="size-4" /> New
            </Link>
          </div>
        }
      />
      <div className="scrollbar-none -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:px-0" role="tablist">
        {TABS.map((t) => (
          <Link
            key={t.key}
            role="tab"
            aria-selected={t.key === tab.key}
            href={`/loops?tab=${t.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
            className={cn(
              "h-8 shrink-0 rounded-full px-3.5 text-sm leading-8 font-medium text-muted-foreground transition-colors hover:text-foreground",
              t.key === tab.key && "bg-foreground text-background hover:text-background",
            )}
          >
            {tr(t.label)}
          </Link>
        ))}
      </div>
      <div className="mb-4">
        <Suspense>
          <SearchInput placeholder="Search people or messages" />
        </Suspense>
      </div>
      {items.length ? (
        <ListCard>
          {items.map((f) =>
            tab.key === "deleted" ? (
              <DeletedRow
                key={f.id}
                id={f.id}
                name={f.contact_name}
                message={f.initial_message}
                deletedAt={(f.deleted_at ?? f.updated_at).toISOString()}
              />
            ) : (
              <FollowupRow key={f.id} f={f} />
            ),
          )}
        </ListCard>
      ) : (
        <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-14 text-center">
          <Repeat className="mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">{q ? `No loops match “${q}”.` : tr(tab.empty)}</p>
        </div>
      )}
    </PageContainer>
  );
}
