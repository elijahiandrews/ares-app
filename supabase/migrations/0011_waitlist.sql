-- Waiting list for the official launch. People join from the marketing site (anon key) through
-- join_waitlist(); nobody but the service role can read the list (see it in the Supabase table editor).
create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text,
  market text,
  source text,
  created_at timestamptz not null default now()
);
create unique index if not exists waitlist_email_key on public.waitlist (lower(email));
alter table public.waitlist enable row level security;
-- No policies: the table is invisible to anon and signed-in users.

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
        market = coalesce(excluded.market, waitlist.market);
  return true;
end;
$$;

revoke all on function public.join_waitlist(text, text, text, text) from public;
grant execute on function public.join_waitlist(text, text, text, text) to anon, authenticated;
