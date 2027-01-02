-- 011: IMAP reply polling state (one row per email integration with IMAP enabled).
create table public.imap_state (
  integration_id uuid primary key references public.integrations (id) on delete cascade,
  uidvalidity bigint,
  last_uid bigint not null default 0,
  last_polled_at timestamptz,
  last_error text,
  lease_until timestamptz,
  processed_total integer not null default 0
);
