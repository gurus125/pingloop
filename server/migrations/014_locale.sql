-- 014: the user's language (web UI; later also system emails).
alter table public.profiles add column locale text not null default 'en' check (locale in ('en', 'hi'));
