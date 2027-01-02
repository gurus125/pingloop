-- 006: TOTP two-factor authentication with recovery codes.
alter table public.users
  add column totp_secret_encrypted text,        -- confirmed secret (2FA on when totp_enabled_at is set)
  add column totp_pending_encrypted text,       -- secret awaiting confirmation during setup
  add column totp_enabled_at timestamptz,
  add column totp_last_step bigint;             -- last accepted 30s step (replay protection)

create table public.mfa_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index mfa_recovery_codes_user_idx on public.mfa_recovery_codes (user_id) where used_at is null;
