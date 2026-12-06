-- Morning email (Dec 5, 2026; Growth and Retention Plan, daily habit). Safe to re-run.
-- Logger's morning brief can also email the user their 3 deals for today.
-- Two switches: app_config.digest_email (the whole feature, OFF until Elijah turns it on) and
-- profiles.digest_email (each user's own choice, on by default, in Settings and by one-click link).

alter table public.profiles add column if not exists digest_email boolean not null default true;
alter table public.profiles add column if not exists digest_token uuid not null default gen_random_uuid();
alter table public.profiles add column if not exists digest_sent_on date;
create unique index if not exists profiles_digest_token on public.profiles (digest_token);

insert into public.app_config (key, value) values ('digest_email', 'false')
on conflict (key) do nothing;

-- One-click stop from the email: no sign-in, only the secret token in the link.
create or replace function public.digest_unsubscribe(p_token uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  with u as (update public.profiles set digest_email = false where digest_token = p_token returning 1)
  select exists (select 1 from u);
$$;
revoke all on function public.digest_unsubscribe(uuid) from public;
grant execute on function public.digest_unsubscribe(uuid) to anon, authenticated;
