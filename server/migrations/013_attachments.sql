-- 013: media attachments (image/PDF) on loops (WA-05). Files are stored in Postgres (bytea,
-- 5 MB cap) so no extra storage service is needed and backups include them.
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  filename text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 5242880),
  sha256 text not null,
  data bytea not null,
  -- WhatsApp media upload cache (media IDs are scoped to the phone number and expire after 30 days).
  wa_media_id text,
  wa_media_phone_id text,
  wa_media_uploaded_at timestamptz,
  created_at timestamptz not null default now()
);
create index attachments_user_idx on public.attachments (user_id, created_at desc);

alter table public.followups add column attachment_id uuid references public.attachments (id) on delete set null;
create index followups_attachment_idx on public.followups (attachment_id) where attachment_id is not null;

alter table public.messages
  add column attachment_id uuid references public.attachments (id) on delete set null,
  add column attachment_note text;        -- why an intended attachment wasn't sent (shown in the thread)
create index messages_attachment_idx on public.messages (attachment_id) where attachment_id is not null;
