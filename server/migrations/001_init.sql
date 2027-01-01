-- PingLoop initial schema (plain PostgreSQL 14+)
-- Source of truth for auth and for the follow-up engine. The BullMQ worker and the
-- /api/cron/tick fallback both read from and write to these tables; Redis only
-- carries transient jobs and can be wiped without losing any schedule.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Users & authentication (PingLoop's own auth — no external auth provider)
-- ---------------------------------------------------------------------------
create extension if not exists citext;

create table public.users (
  id uuid primary key default gen_random_uuid(),
  email citext not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- scrypt$N$r$p$salt$hash (node:crypto)
  password_hash text not null,
  email_verified_at timestamptz,
  password_changed_at timestamptz not null default now(),
  failed_logins integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Opaque session tokens; only the SHA-256 hash is stored.
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_idx on public.sessions (user_id);
create index sessions_expiry_idx on public.sessions (expires_at);

-- Single-use tokens for password reset and email verification (hash only).
create table public.auth_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  purpose text not null check (purpose in ('password_reset', 'email_verify')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index auth_tokens_user_idx on public.auth_tokens (user_id, purpose);

create table public.profiles (
  id uuid primary key references public.users (id) on delete cascade,
  full_name text,
  timezone text not null default 'UTC',
  default_channels text[] not null default array['whatsapp']::text[],
  default_interval_minutes integer not null default 1440,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Contacts
-- ---------------------------------------------------------------------------
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  phone text check (phone is null or phone ~ '^\+[1-9][0-9]{6,14}$'),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_has_address check (phone is not null or email is not null)
);

create unique index contacts_user_phone_uniq on public.contacts (user_id, phone) where phone is not null;
create unique index contacts_user_email_uniq on public.contacts (user_id, lower(email)) where email is not null;
create index contacts_phone_idx on public.contacts (phone) where phone is not null;
create index contacts_email_idx on public.contacts (lower(email)) where email is not null;

-- ---------------------------------------------------------------------------
-- Follow-ups ("loops")
-- ---------------------------------------------------------------------------
create table public.followups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  channels text[] not null check (
    cardinality(channels) between 1 and 2
    and channels <@ array['whatsapp', 'email']::text[]
  ),
  subject text,
  initial_message text not null check (char_length(initial_message) between 1 and 4096),
  followup_message text check (followup_message is null or char_length(followup_message) <= 4096),
  interval_minutes integer not null check (interval_minutes between 1 and 525600),
  deadline timestamptz,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  max_attempts integer not null default 3 check (max_attempts between 1 and 50),
  stop_on_reply boolean not null default true,

  -- engine state
  status text not null default 'active' check (status in ('active', 'paused', 'completed', 'cancelled', 'expired', 'failed')),
  status_reason text,
  start_at timestamptz not null default now(),
  next_run_at timestamptz,
  attempts_made integer not null default 0,
  consecutive_failures integer not null default 0,
  last_attempt_at timestamptz,
  replied_at timestamptz,
  completed_at timestamptz,
  lease_until timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint followups_deadline_after_start check (deadline is null or deadline > start_at)
);

create index followups_user_status_idx on public.followups (user_id, status, next_run_at);
create index followups_due_idx on public.followups (next_run_at) where status = 'active';
create index followups_contact_idx on public.followups (contact_id);

-- ---------------------------------------------------------------------------
-- Messages (outbound attempts + inbound replies)
-- ---------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  followup_id uuid references public.followups (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  direction text not null check (direction in ('outbound', 'inbound')),
  channel text not null check (channel in ('whatsapp', 'email')),
  kind text not null check (kind in ('initial', 'followup', 'reply', 'test')),
  attempt_no integer,
  subject text,
  body text not null,
  to_address text,
  from_address text,
  -- queued -> sending -> sent -> delivered -> read   (real providers)
  -- simulated                                        (mock mode; never delivered)
  -- failed                                           (permanent or retries exhausted)
  -- received                                         (inbound)
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'simulated', 'received')),
  provider text check (provider in ('whatsapp_cloud', 'smtp', 'resend', 'mock')),
  provider_message_id text,
  is_mock boolean not null default false,
  error_code text,
  error_message text,
  retry_count integer not null default 0,
  next_retry_at timestamptz,
  scheduled_for timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Duplicate prevention: one outbound message per follow-up attempt per channel.
create unique index messages_attempt_uniq on public.messages (followup_id, attempt_no, channel)
  where direction = 'outbound' and kind in ('initial', 'followup');
create unique index messages_provider_id_uniq on public.messages (provider, provider_message_id)
  where provider_message_id is not null;
create index messages_user_created_idx on public.messages (user_id, created_at desc);
create index messages_followup_idx on public.messages (followup_id, created_at);
create index messages_status_idx on public.messages (user_id, status);
create index messages_pending_idx on public.messages (next_retry_at) where status in ('queued', 'sending');

create table public.message_events (
  id bigint generated always as identity primary key,
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  event text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index message_events_message_idx on public.message_events (message_id, created_at);

-- ---------------------------------------------------------------------------
-- Integrations (per-user channel configuration)
-- ---------------------------------------------------------------------------
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  type text not null check (type in ('whatsapp', 'email')),
  mode text not null default 'mock' check (mode in ('mock', 'live')),
  config jsonb not null default '{}'::jsonb,
  has_secret boolean not null default false,
  status text not null default 'unverified' check (status in ('unverified', 'ok', 'error')),
  last_error text,
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, type)
);

-- Encrypted secrets (AES-256-GCM, key held by the server in ENCRYPTION_KEY).
-- Never returned by the API.
create table public.integration_secrets (
  integration_id uuid primary key references public.integrations (id) on delete cascade,
  ciphertext text not null,
  updated_at timestamptz not null default now()
);

create index integrations_wa_phone_idx on public.integrations ((config ->> 'phoneNumberId')) where type = 'whatsapp';

-- Raw webhook log for debugging and replay.
create table public.webhook_events (
  id bigint generated always as identity primary key,
  source text not null,
  signature_valid boolean,
  payload jsonb,
  processed boolean not null default false,
  error text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger users_touch before update on public.users for each row execute function public.touch_updated_at();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger contacts_touch before update on public.contacts for each row execute function public.touch_updated_at();
create trigger followups_touch before update on public.followups for each row execute function public.touch_updated_at();
create trigger messages_touch before update on public.messages for each row execute function public.touch_updated_at();
create trigger integrations_touch before update on public.integrations for each row execute function public.touch_updated_at();

