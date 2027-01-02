-- 004: email-change tokens carry the requested new address.
alter table public.auth_tokens drop constraint auth_tokens_purpose_check;
alter table public.auth_tokens add constraint auth_tokens_purpose_check check (purpose in ('password_reset', 'email_verify', 'email_change'));
alter table public.auth_tokens add column new_email citext;
