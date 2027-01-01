import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { api } from "@/lib/api";
import { PageContainer, PageHeader } from "@/components/app/app-shell";
import { SuppressionList, type Suppression } from "./list";

export const metadata: Metadata = { title: "Do-not-contact list" };

export default async function DoNotContactPage() {
  const { items } = await api<{ items: Suppression[] }>("/api/suppressions");
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/settings" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Settings
      </Link>
      <PageHeader
        title="Do-not-contact list"
        description="People who replied STOP, unsubscribed, or whose email bounced. PingLoop never messages these addresses."
      />
      <SuppressionList items={items.map((i) => ({ ...i, created_at: new Date(i.created_at).toISOString() }))} />
    </PageContainer>
  );
}
