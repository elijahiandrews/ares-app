-- Lookup abuse limits and optional Turnstile clearance before a new account is created.
-- Not applied to production by this repo. Safe to re-run.

-- Address analyses share the daily usage counter. The check constraint was created inline in 0015.
alter table public.usage_daily drop constraint if exists usage_daily_kind_check;
alter table public.usage_daily add constraint usage_daily_kind_check
  check (kind in ('ai_drafts', 'texts_out', 'analyses'));

-- Security ceiling until a plan says otherwise. 0 would close analyses for everyone.
insert into public.app_config (key, value) values ('daily_analyses', '100')
on conflict (key) do nothing;

-- Web signup can be required to pass Turnstile first. Default off so phone signup and a missing
-- TURNSTILE_SECRET_KEY do not lock anyone out. Set the value to 'true' after the secret is in place.
insert into public.app_config (key, value) values ('signup_turnstile', 'false')
on conflict (key) do nothing;

create table if not exists public.signup_clearances (
  email text primary key,
  until timestamptz not null
);
alter table public.signup_clearances enable row level security;
revoke all on public.signup_clearances from public, anon, authenticated;

create or replace function public.record_signup_clearance(p_email text, p_minutes integer default 20)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
begin
  if e = '' then return; end if;
  insert into public.signup_clearances (email, until)
  values (e, now() + make_interval(mins => greatest(p_minutes, 1)))
  on conflict (email) do update set until = excluded.until;
end;
$$;
revoke all on function public.record_signup_clearance(text, integer) from public, anon, authenticated;
grant execute on function public.record_signup_clearance(text, integer) to service_role;

create or replace function public.enforce_signup_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(new.email, '')));
begin
  if not public.signup_allowed(new.email) then
    raise exception 'Join the waitlist at acqdesk.app. Public signup opens January 2, 2027.'
      using errcode = 'P0001';
  end if;
  if coalesce((select value from public.app_config where key = 'signup_turnstile'), 'false') = 'true' then
    if not exists (select 1 from public.signup_clearances c where c.email = e and c.until > now()) then
      raise exception 'Confirm you are a person, then create your account again.'
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
