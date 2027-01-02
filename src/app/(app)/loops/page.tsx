import type { Metadata } from "next";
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

export const metadata: Metadata = { title: "Loops" };

const TABS: { key: FollowupListFilter; label: string; empty: string }[] = [
  { key: "active", label: "Active", empty: "No loops are mid-conversation right now." },
  { key: "scheduled", label: "Scheduled", empty: "Nothing scheduled. Schedule a first message from More options when composing." },
  { key: "paused", label: "Paused", empty: "No paused loops." },
  { key: "completed", label: "Completed", empty: "Completed and cancelled loops will appear here." },
  { key: "attention", label: "Attention", empty: "Nothing needs attention — no overdue or failed loops." },
  { key: "all", label: "All", empty: "No loops yet." },
  { key: "deleted", label: "Deleted", empty: "Nothing deleted in the last 30 days." },
];

export default async function LoopsPage({ searchParams }: PageProps<"/loops">) {
  const sp = await searchParams;
  const tabKey = (typeof sp.tab === "string" ? sp.tab : "active") as FollowupListFilter;
  const tab = TABS.find((t) => t.key === tabKey) ?? TABS[0];
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const { items } = await api<{ items: FollowupWithContact[] }>(`/api/followups?filter=${tab.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`);

  return (
    <PageContainer>
      <AutoRefresh />
      <PageHeader
        title="Loops"
        description="Every follow-up PingLoop is running for you."
        action={
          <div className="flex gap-2">
            <Link href="/schedule" className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium">
              <CalendarDays className="size-4" /> Schedule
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
            {t.label}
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
          <p className="text-sm text-muted-foreground">{q ? `No loops match “${q}”.` : tab.empty}</p>
        </div>
      )}
    </PageContainer>
  );
}
