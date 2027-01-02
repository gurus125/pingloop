-- 002: production hardening
--   worker heartbeat, webhook replay protection, opt-outs/suppression, audit log,
--   idempotency keys, quiet hours & business days, email signature, saved templates,
--   WhatsApp 24h window tracking, version info.

-- Worker liveness (readiness checks fail if no worker has checked in recently).
create table public.worker_heartbeats (
  id text primary key,                    -- hostname:pid
  hostname text not null,
  pid integer not null,
  version text,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- Webhook replay protection: identical deliveries are recognised by body hash.
alter table public.webhook_events add column body_hash text;
create unique index webhook_events_dedupe_idx on public.webhook_events (source, body_hash) where body_hash is not null;
create index webhook_events_created_idx on public.webhook_events (created_at);

-- Suppression list: addresses that must never be messaged again by this user.
create table public.suppressions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'email')),
  address text not null,                  -- +E164 or lowercase email
  reason text not null check (reason in ('opt_out', 'unsubscribe', 'hard_bounce', 'complaint', 'manual')),
  detail text,
  created_at timestamptz not null default now(),
  unique (user_id, channel, address)
);
create index suppressions_lookup_idx on public.suppressions (channel, address);

-- Security audit trail.
create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references public.users (id) on delete cascade,
  event text not null,
  ip text,
  user_agent text,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_user_idx on public.audit_log (user_id, created_at desc);

-- Idempotency keys for POSTs retried by flaky mobile networks.
create table public.idempotency_keys (
  user_id uuid not null references public.users (id) on delete cascade,
  key text not null,
  route text not null,
  status_code integer not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
create index idempotency_keys_created_idx on public.idempotency_keys (created_at);

-- Sending preferences.
alter table public.profiles
  add column quiet_hours_start smallint check (quiet_hours_start between 0 and 1439),
  add column quiet_hours_end smallint check (quiet_hours_end between 0 and 1439),
  add column business_days_only boolean not null default false,
  add column email_signature text check (email_signature is null or char_length(email_signature) <= 1000);

-- Saved message templates (reusable text in the composer).
create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  body text not null check (char_length(body) between 1 and 4096),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);
create trigger message_templates_touch before update on public.message_templates for each row execute function public.touch_updated_at();

-- WhatsApp 24h customer-service window: last time the contact wrote to us on WhatsApp.
alter table public.contacts add column last_whatsapp_inbound_at timestamptz;

-- Loops can be created from another loop ("follow up again").
alter table public.followups add column source_followup_id uuid references public.followups (id) on delete set null;

-- Faster history pagination and per-day send counting.
create index messages_user_sent_idx on public.messages (user_id, sent_at desc) where direction = 'outbound';
