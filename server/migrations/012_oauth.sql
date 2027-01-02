-- 012: external identities (Sign in with Google).
create table public.oauth_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  provider text not null check (provider in ('google', 'microsoft')),
  subject text not null,                 -- the provider's stable user id ("sub")
  email citext,
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  unique (provider, subject)
);
create index oauth_identities_user_idx on public.oauth_identities (user_id);
