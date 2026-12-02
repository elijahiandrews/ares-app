-- Launch access (Dec 2026).
-- 1. New signups before public open (billing_public_open_at, Jan 2 2027) must be on the waitlist
--    or on signup_invites. Flag signup_requires_waitlist defaults to 'true'. Existing accounts
--    are untouched: the trigger is BEFORE INSERT on auth.users only. Sign-in is not affected.
-- 2. Waitlist rows get an unsubscribe token and a welcome-sent stamp for the Resend email.
-- 3. Custom-plan requests ($3,000/year) from the marketing site.
-- 4. Closed deals that never got closed_at are stamped from updated_at so "closed this month" can see them.

insert into public.app_config (key, value)
values ('signup_requires_waitlist', 'true')
on conflict (key) do nothing;

create table if not exists public.signup_invites (
  email text primary key,
  note text,
  created_at timestamptz not null default now()
);
alter table public.signup_invites enable row level security;
revoke all on public.signup_invites from public, anon, authenticated;

-- True when this email may create an account. Granted to anon so the app can explain a refusal
-- before it calls sign-up. The trigger below is what actually blocks the insert.
create or replace function public.signup_allowed(p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  flag text;
  opens timestamptz;
begin
  select value into flag from public.app_config where key = 'signup_requires_waitlist';
  if coalesce(flag, 'true') = 'false' then
    return true;
  end if;
  begin
    select nullif(value, '')::timestamptz into opens from public.app_config where key = 'billing_public_open_at';
  exception when others then
    opens := null;
  end;
  if opens is not null and now() >= opens then
    return true;
  end if;
  if e = '' then
    return false;
  end if;
  if exists (select 1 from public.waitlist where lower(email) = e) then
    return true;
  end if;
  if exists (select 1 from public.signup_invites where lower(email) = e) then
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.signup_allowed(text) from public;
grant execute on function public.signup_allowed(text) to anon, authenticated;

create or replace function public.enforce_signup_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.signup_allowed(new.email) then
    raise exception 'Join the waitlist at acqdesk.app. Public signup opens January 2, 2027.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_signup_gate() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function public.enforce_signup_gate() to supabase_auth_admin;
  end if;
end $$;

drop trigger if exists signup_gate on auth.users;
create trigger signup_gate
  before insert on auth.users
  for each row
  execute function public.enforce_signup_gate();

-- Waitlist mail: a token for the unsubscribe link, and whether the welcome email already went out.
alter table public.waitlist
  add column if not exists unsub_token uuid,
  add column if not exists unsubscribed_at timestamptz,
  add column if not exists welcome_sent_at timestamptz;
update public.waitlist set unsub_token = gen_random_uuid() where unsub_token is null;
alter table public.waitlist alter column unsub_token set default gen_random_uuid();
alter table public.waitlist alter column unsub_token set not null;
create unique index if not exists waitlist_unsub_token_key on public.waitlist (unsub_token);

create or replace function public.join_waitlist(p_email text, p_role text default null, p_market text default null, p_source text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
begin
  if length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  insert into public.waitlist (email, role, market, source)
  values (e, left(nullif(trim(p_role), ''), 40), left(nullif(trim(p_market), ''), 80), left(nullif(trim(p_source), ''), 120))
  on conflict (lower(email)) do update
    set role = coalesce(excluded.role, waitlist.role),
        market = coalesce(excluded.market, waitlist.market),
        -- a person who unsubscribed and joins again is back on the list, and can get the welcome email again
        unsubscribed_at = null,
        welcome_sent_at = case when waitlist.unsubscribed_at is not null then null else waitlist.welcome_sent_at end;
  return true;
end;
$$;
revoke all on function public.join_waitlist(text, text, text, text) from public;
grant execute on function public.join_waitlist(text, text, text, text) to anon, authenticated;

create or replace function public.unsubscribe_waitlist(p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_token is null then
    return false;
  end if;
  update public.waitlist
  set unsubscribed_at = coalesce(unsubscribed_at, now())
  where unsub_token = p_token;
  return found;
end;
$$;
revoke all on function public.unsubscribe_waitlist(uuid) from public;
grant execute on function public.unsubscribe_waitlist(uuid) to anon, authenticated;

create table if not exists public.custom_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text,
  company text,
  market text,
  note text,
  created_at timestamptz not null default now()
);
alter table public.custom_requests enable row level security;
revoke all on public.custom_requests from public, anon, authenticated;

create or replace function public.request_custom_plan(
  p_email text,
  p_name text default null,
  p_company text default null,
  p_market text default null,
  p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
begin
  if length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  insert into public.custom_requests (email, name, company, market, note)
  values (
    e,
    left(nullif(trim(p_name), ''), 80),
    left(nullif(trim(p_company), ''), 80),
    left(nullif(trim(p_market), ''), 120),
    left(nullif(trim(p_note), ''), 2000)
  );
  return true;
end;
$$;
revoke all on function public.request_custom_plan(text, text, text, text, text) from public;
grant execute on function public.request_custom_plan(text, text, text, text, text) to anon, authenticated;

-- Closed deals saved before closed_at was written still show a projected figure and were missing
-- from "closed this month". Stamp them once from the last update we have.
update public.deals
set closed_at = updated_at
where stage = 'closed' and closed_at is null and updated_at is not null;
