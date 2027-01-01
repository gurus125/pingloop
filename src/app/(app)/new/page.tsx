import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { getProfile, listContacts } from "@/lib/data/misc";
import { getIntegrations } from "@/lib/channels/integrations";
import { Composer } from "./composer";

export const metadata: Metadata = { title: "New follow-up" };

export default async function NewPage({ searchParams }: PageProps<"/new">) {
  const user = await requireUser();
  const sp = await searchParams;
  const [profile, contacts, integrations] = await Promise.all([getProfile(user.id), listContacts(user.id), getIntegrations(user.id)]);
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
