-- 007: personal API tokens for automations (hash only; shown once at creation).
create table public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  token_hash text not null unique,
  prefix text not null,                    -- first characters, to recognise a token in the UI
  scopes text[] not null default array['read']::text[] check (scopes <@ array['read', 'write']::text[]),
  last_used_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index api_tokens_user_idx on public.api_tokens (user_id);
