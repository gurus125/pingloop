"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, Loader2 } from "lucide-react";
import { ChannelIcon, MessageStatusIcon, messageStatusLabel } from "@/components/app/badges";
import { smartDate } from "@/lib/format";
import type { MessageWithContext } from "@shared/types";
import { useT } from "@/i18n/client";

type Row = Omit<MessageWithContext, "created_at" | "sent_at"> & { created_at: string; sent_at: string | null };

/** Cursor pagination: fetches older messages with ?before=<created_at of the last row>. */
export function LoadMore({ initialCursor, query, tz }: { initialCursor: string | null; query: string; tz: string }) {
  const { t } = useT();
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState(initialCursor);
  const [busy, setBusy] = useState(false);
  if (!cursor && !rows.length) return null;

  async function more() {
    if (!cursor) return;
    setBusy(true);
    const qs = new URLSearchParams(query);
    qs.set("before", cursor);
    qs.set("limit", "100");
    const res = await fetch(`/api/messages?${qs}`);
    const json = (await res.json()) as { items: Row[]; nextCursor: string | null };
    setBusy(false);
    setRows((r) => [...r, ...json.items]);
    setCursor(json.nextCursor);
  }

  return (
    <>
      {rows.length > 0 && (
        <div className="mt-2 divide-y overflow-hidden rounded-2xl border bg-card">
          {rows.map((m) => (
            <Link key={m.id} href={m.followup_id ? `/loops/${m.followup_id}` : "#"} className="flex items-start gap-3 px-4 py-3 hover:bg-muted/50" data-testid="history-row">
              <div className="relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                <ChannelIcon channel={m.channel} className="size-4" />
                {m.direction === "inbound" && <ArrowDownLeft className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full bg-background text-primary" />}
              </div>
              <div className="min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{m.contact_name ?? m.to_address ?? m.from_address ?? "Unknown"}</span>
                <p className="line-clamp-2 text-sm text-muted-foreground">{m.body}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                <span className="text-[11px] text-muted-foreground tabular-nums">{smartDate(m.sent_at ?? m.created_at, tz)}</span>
                <span className="inline-flex items-center gap-1 text-[11px]">
                  <MessageStatusIcon status={m.status} isMock={m.is_mock} channel={m.channel} />
                  {messageStatusLabel(m.status, m.channel, m.is_mock, t)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
      {cursor && (
        <div className="mt-4 flex justify-center">
          <button onClick={more} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl border bg-card px-4 text-sm font-medium" data-testid="load-more">
            {busy && <Loader2 className="size-4 animate-spin" />} Load older messages
          </button>
        </div>
      )}
    </>
  );
}
