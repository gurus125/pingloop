import type { Metadata } from "next";
import { api, requireUser } from "@/lib/api";
import type { ContactWithStats, IntegrationView } from "@shared/types";
import { Composer } from "./composer";

export const metadata: Metadata = { title: "New follow-up" };

export default async function NewPage({ searchParams }: PageProps<"/new">) {
  const [{ profile }, sp, { items: contacts }, { integrations }] = await Promise.all([
    requireUser(),
    searchParams,
    api<{ items: ContactWithStats[] }>("/api/contacts"),
    api<{ integrations: IntegrationView[] }>("/api/integrations"),
  ]);
  const mock = {
    whatsapp: (integrations.find((i) => i.type === "whatsapp")?.mode ?? "mock") === "mock",
    email: (integrations.find((i) => i.type === "email")?.mode ?? "mock") === "mock",
  };
  return (
    <Composer
      contacts={contacts.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email }))}
      defaults={{ channels: profile.default_channels as ("whatsapp" | "email")[], intervalMinutes: profile.default_interval_minutes }}
      initialContactId={typeof sp.contactId === "string" ? sp.contactId : undefined}
      mock={mock}
    />
  );
}
