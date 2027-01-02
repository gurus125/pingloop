import type { Metadata } from "next";
import { api, requireUser } from "@/lib/api";
import type { ContactWithStats, IntegrationView, FollowupWithContact, AttachmentMeta } from "@shared/types";
import { Composer } from "./composer";

export const metadata: Metadata = { title: "New follow-up" };

export default async function NewPage({ searchParams }: PageProps<"/new">) {
  const sp = await searchParams;
  const from = typeof sp.from === "string" && /^[0-9a-f-]{36}$/i.test(sp.from) ? sp.from : null;
  const [{ profile }, { items: contacts }, { integrations }, { items: templates }, source] = await Promise.all([
    requireUser(),
    api<{ items: ContactWithStats[] }>("/api/contacts"),
    api<{ integrations: IntegrationView[] }>("/api/integrations"),
    api<{ items: { id: string; name: string; body: string }[] }>("/api/templates"),
    from ? api<{ followup: FollowupWithContact; attachments: AttachmentMeta[] } | null>(`/api/followups/${from}`, { allow404: true }) : Promise.resolve(null),
  ]);
  const f = source?.followup;
  const mock = {
    whatsapp: (integrations.find((i) => i.type === "whatsapp")?.mode ?? "mock") === "mock",
    email: (integrations.find((i) => i.type === "email")?.mode ?? "mock") === "mock",
  };
  return (
    <Composer
      contacts={contacts.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email }))}
      defaults={{ channels: profile.default_channels as ("whatsapp" | "email")[], intervalMinutes: profile.default_interval_minutes }}
      initialContactId={typeof sp.contactId === "string" ? sp.contactId : f?.contact_id}
      templates={templates}
      emailSignature={profile.email_signature}
      sharedText={typeof sp.text === "string" ? sp.text.slice(0, 4096) : undefined}
      prefill={
        f
          ? {
              channels: f.channels,
              subject: f.subject,
              message: f.initial_message,
              followup: f.followup_message,
              intervalMinutes: f.interval_minutes,
              maxAttempts: f.max_attempts,
              priority: f.priority,
              stopOnReply: f.stop_on_reply,
              // "Follow up again" reuses the same file (no re-upload needed).
              attachment: source?.attachments.find((a) => a.id === f.attachment_id) ?? null,
            }
          : undefined
      }
      mock={mock}
    />
  );
}
