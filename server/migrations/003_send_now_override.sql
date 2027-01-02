-- 003: "Send next message now" bypasses quiet hours / business days exactly once.
alter table public.followups add column bypass_window_once boolean not null default false;
