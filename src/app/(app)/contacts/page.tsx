import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Users, Mail, MessageCircle } from "lucide-react";
import { api } from "@/lib/api";
import type { ContactWithStats } from "@shared/types";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { ContactAvatar } from "@/components/app/badges";
import { ListCard } from "@/components/app/followup-row";
import { SearchInput } from "@/components/app/search-input";
import { relative } from "@/lib/format";
import { ContactFormDialog } from "./contact-form";
import { ImportCsvButton } from "./import-csv";

export const metadata: Metadata = { title: "Contacts" };

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const { items: contacts } = await api<{ items: ContactWithStats[] }>(`/api/contacts${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  return (
    <PageContainer>
      <PageHeader title="Contacts" description="People you follow up with. Created automatically when you start a loop." action={
          <div className="flex gap-2">
            <ImportCsvButton />
            <ContactFormDialog />
          </div>
        }
      />
      <div className="mb-4">
        <Suspense>
          <SearchInput placeholder="Search by name, phone or email" />
        </Suspense>
      </div>
      {contacts.length ? (
        <ListCard>
          {contacts.map((c) => (
            <Link key={c.id} href={`/contacts/${c.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50">
              <ContactAvatar name={c.name} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{c.name}</div>
                <div className="flex items-center gap-3 truncate text-xs text-muted-foreground">
                  {c.phone && (
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="size-3 text-[#1fa855]" />
                      {c.phone}
                    </span>
                  )}
                  {c.email && (
                    <span className="inline-flex items-center gap-1 truncate">
                      <Mail className="size-3 text-info" />
                      {c.email}
                    </span>
                  )}
                </div>
              </div>
              <div className="shrink-0 text-right">
                {c.open_loops > 0 ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{c.open_loops} open</span>
                ) : (
                  <span className="text-[11px] text-muted-foreground">{c.total_loops} loops</span>
                )}
                {c.last_activity && <div className="mt-1 text-[11px] text-muted-foreground">{relative(c.last_activity)}</div>}
              </div>
            </Link>
          ))}
        </ListCard>
      ) : (
        <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-14 text-center">
          <Users className="mb-3 size-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">{q ? `No contacts match “${q}”.` : "No contacts yet. Start a follow-up or add one."}</p>
        </div>
      )}
    </PageContainer>
  );
}
