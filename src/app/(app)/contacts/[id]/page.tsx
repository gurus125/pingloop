import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MessageCircle, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getContact } from "@/lib/data/misc";
import { listFollowups } from "@/lib/data/followups";
import { PageContainer } from "@/components/app/app-shell";
import { ContactAvatar } from "@/components/app/badges";
import { FollowupRow, ListCard } from "@/components/app/followup-row";
import { ContactFormDialog } from "../contact-form";
import { DeleteContactButton } from "./delete-contact";

export const metadata: Metadata = { title: "Contact" };

export default async function ContactPage({ params }: PageProps<"/contacts/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const contact = await getContact(user.id, id);
  if (!contact) notFound();
  const loops = await listFollowups(user.id, "all", { contactId: id });
  return (
    <PageContainer className="max-w-3xl">
      <Link href="/contacts" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Contacts
      </Link>
      <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card p-6 text-center">
        <ContactAvatar name={contact.name} className="size-16 text-xl" />
        <div>
          <h1 className="text-xl font-semibold">{contact.name}</h1>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">
            {contact.phone && (
              <a href={`tel:${contact.phone}`} className="inline-flex items-center gap-1 hover:text-foreground">
                <MessageCircle className="size-3.5 text-[#1fa855]" />
                {contact.phone}
              </a>
            )}
            {contact.email && (
              <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-1 hover:text-foreground">
                <Mail className="size-3.5 text-info" />
                {contact.email}
              </a>
            )}
          </div>
          {contact.notes && <p className="mt-3 text-sm whitespace-pre-wrap text-muted-foreground">{contact.notes}</p>}
        </div>
        <div className="flex gap-2">
          <Link href={`/new?contactId=${contact.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground">
            <Plus className="size-4" /> Follow up
          </Link>
          <ContactFormDialog contact={contact} />
          <DeleteContactButton id={contact.id} name={contact.name} loops={loops.length} />
        </div>
      </div>
      <h2 className="mt-8 mb-3 text-sm font-semibold">Loops</h2>
      {loops.length ? (
        <ListCard>
          {loops.map((f) => (
            <FollowupRow key={f.id} f={f} />
          ))}
        </ListCard>
      ) : (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">No loops with {contact.name} yet.</p>
      )}
    </PageContainer>
  );
}
