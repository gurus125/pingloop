-- 005: channel escalation + outgoing webhooks (transactional outbox).

-- Escalation: with two channels, attempts 1..escalate_after use only channels[1] (the primary);
-- later attempts use every channel.
alter table public.followups add column escalate_after integer check (escalate_after is null or escalate_after between 1 and 49);

-- Outgoing webhooks to the user's own systems.
create table public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  url text not null check (char_length(url) <= 2000),
  secret_encrypted text not null,
  events text[] not null default array['reply.received', 'loop.closed', 'message.failed']::text[],
  enabled boolean not null default true,
  last_status integer,
  last_error text,
  last_delivery_at timestamptz,
  created_at timestamptz not null default now()
);
create index webhook_endpoints_user_idx on public.webhook_endpoints (user_id) where enabled;

-- Outbox rows are written by triggers in the same transaction as the change they describe.
create table public.event_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  type text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index event_outbox_pending_idx on public.event_outbox (id) where processed_at is null;

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references public.webhook_endpoints (id) on delete cascade,
  event_id bigint not null references public.event_outbox (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  response_code integer,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (endpoint_id, event_id)
);
create index webhook_deliveries_due_idx on public.webhook_deliveries (next_attempt_at) where status = 'pending';

create or replace function public.pl_has_endpoints(uid uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.webhook_endpoints where user_id = uid and enabled)
$$;

create or replace function public.pl_followup_outbox() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status
     and new.status in ('completed', 'cancelled', 'expired', 'failed')
     and pl_has_endpoints(new.user_id) then
    insert into event_outbox (user_id, type, data) values (new.user_id, 'loop.closed', jsonb_build_object(
      'followup_id', new.id, 'contact_id', new.contact_id, 'status', new.status, 'reason', new.status_reason,
      'attempts_made', new.attempts_made, 'replied_at', new.replied_at));
  end if;
  return new;
end $$;
create trigger followups_outbox after update of status on public.followups for each row execute function public.pl_followup_outbox();

create or replace function public.pl_message_outbox() returns trigger language plpgsql set search_path = public as $$
begin
  if not pl_has_endpoints(new.user_id) then return new; end if;
  if tg_op = 'INSERT' and new.direction = 'inbound' then
    insert into event_outbox (user_id, type, data) values (new.user_id, 'reply.received', jsonb_build_object(
      'message_id', new.id, 'followup_id', new.followup_id, 'contact_id', new.contact_id, 'channel', new.channel,
      'from', new.from_address, 'body', new.body, 'simulated', new.is_mock, 'received_at', coalesce(new.sent_at, new.created_at)));
  elsif tg_op = 'UPDATE' and new.direction = 'outbound' and new.status = 'failed' and old.status is distinct from 'failed' then
    insert into event_outbox (user_id, type, data) values (new.user_id, 'message.failed', jsonb_build_object(
      'message_id', new.id, 'followup_id', new.followup_id, 'contact_id', new.contact_id, 'channel', new.channel,
      'error_code', new.error_code, 'error', new.error_message));
  end if;
  return new;
end $$;
create trigger messages_outbox_ins after insert on public.messages for each row execute function public.pl_message_outbox();
create trigger messages_outbox_upd after update of status on public.messages for each row execute function public.pl_message_outbox();
