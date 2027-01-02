import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { History as HistoryIcon, ArrowDownLeft } from "lucide-react";
import { api, requireUser } from "@/lib/api";
import type { MessageWithContext } from "@shared/types";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { ChannelIcon, MessageStatusIcon, messageStatusLabel } from "@/components/app/badges";
import { ListCard } from "@/components/app/followup-row";
import { SearchInput } from "@/components/app/search-input";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { smartDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LoadMore } from "./load-more";
import { getI18n } from "@/i18n/server";

export const metadata: Metadata = { title: "Message history" };

const FILTERS = [
  { label: "All", params: {} },
  { label: "WhatsApp", params: { channel: "whatsapp" } },
  { label: "Email", params: { channel: "email" } },
  { label: "Replies", params: { direction: "inbound" } },
  { label: "Delivered", params: { status: "delivered" } },
  { label: "Failed", params: { status: "failed" } },
  { label: "Simulated", params: { status: "simulated" } },
] as const;

export default async function HistoryPage({ searchParams }: PageProps<"/history">) {
  const [sp, { t }] = await Promise.all([searchParams, getI18n()]);
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const current = { channel: get("channel"), status: get("status"), direction: get("direction") };
  const filterQs = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...current, q: get("q") })) if (v) filterQs.set(k, v);
  const qs = new URLSearchParams(filterQs);
  qs.set("limit", "100");
  const [{ items, nextCursor }, { profile }] = await Promise.all([
    api<{ items: MessageWithContext[]; nextCursor: Date | null }>(`/api/messages?${qs}`),
    requireUser(),
  ]);
  const activeIdx = FILTERS.findIndex((f) => {
    const p = f.params as Record<string, string>;
    return (p.channel ?? undefined) === current.channel && (p.status ?? undefined) === current.status && (p.direction ?? undefined) === current.direction;
  });

  return (
    <PageContainer>
      <AutoRefresh />
      <PageHeader title="Message history" description="Every message sent, received, retried or failed — with its real delivery status." />
      <div className="scrollbar-none -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:px-0">
        {FILTERS.map((f, i) => (
          <Link
            key={f.label}
            href={`/history?${new URLSearchParams(f.params as Record<string, string>).toString()}`}
            className={cn(
              "h-8 shrink-0 rounded-full px-3.5 text-sm leading-8 font-medium text-muted-foreground hover:text-foreground",
              i === activeIdx && "bg-foreground text-background hover:text-background",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>
      <div className="mb-4">
        <Suspense>
          <SearchInput placeholder="Search messages" />
        </Suspense>
      </div>
      {items.length ? (
        <ListCard>
          {items.map((m) => {
            const inner = (
              <>
                <div className="relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                  <ChannelIcon channel={m.channel} className="size-4" />
                  {m.direction === "inbound" && (
                    <ArrowDownLeft className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full bg-background text-primary" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{m.contact_name ?? m.to_address ?? m.from_address ?? "Unknown"}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {m.direction === "inbound" ? "replied" : m.kind === "initial" ? "first message" : m.kind === "test" ? "test" : `follow-up #${(m.attempt_no ?? 2) - 1}`}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{m.body}</p>
                  {m.status === "failed" && m.error_message && <p className="mt-1 line-clamp-2 text-xs text-destructive">{m.error_message}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                  <span className="text-[11px] text-muted-foreground tabular-nums" title={(m.sent_at ?? m.created_at).toLocaleString()}>
                    {smartDate(m.sent_at ?? m.created_at, profile.timezone)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px]">
                    <MessageStatusIcon status={m.status} isMock={m.is_mock} channel={m.channel} />
                    {messageStatusLabel(m.status, m.channel, m.is_mock, t)}
                  </span>
                </div>
              </>
            );
            return m.followup_id ? (
              <Link key={m.id} href={`/loops/${m.followup_id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-muted/50" data-testid="history-row">
                {inner}
              </Link>
            ) : (
              <div key={m.id} className="flex items-start gap-3 px-4 py-3" data-testid="history-row">
                {inner}
              </div>
            );
          })}
        </ListCard>
      ) : (
        <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-14 text-center">
          <HistoryIcon className="mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">No messages here yet.</p>
        </div>
      )}
      <LoadMore initialCursor={nextCursor ? nextCursor.toISOString() : null} query={filterQs.toString()} tz={profile.timezone} />
    </PageContainer>
  );
}
