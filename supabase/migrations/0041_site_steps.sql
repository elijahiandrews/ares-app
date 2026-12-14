-- Step counts for the public funnel (Elijah, Dec 13 2026: "lets add those step counts").
-- /check, the max offer calculator and the homepage forms call count_site_step(step) with the public anon key.
-- Counts only: no email, IP, device id or address is stored. One row per day per step.
create table if not exists public.site_steps (
  day date not null,
  step text not null,
  n integer not null default 0,
  primary key (day, step)
);
alter table public.site_steps enable row level security;
revoke all on public.site_steps from anon, authenticated;

create or replace function public.count_site_step(p_step text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_step is null or p_step not in (
    'check_view', 'check_submit', 'check_value', 'check_error', 'check_email_ask', 'check_joined', 'check_offer', 'check_open_desk',
    'calc_view', 'calc_fill', 'calc_value', 'calc_email_ask', 'calc_joined',
    'home_view', 'home_joined', 'home_open_desk'
  ) then
    return;
  end if;
  insert into public.site_steps as s (day, step, n)
  values ((now() at time zone 'America/Chicago')::date, p_step, 1)
  on conflict (day, step) do update set n = s.n + 1;
end;
$$;
revoke all on function public.count_site_step(text) from public;
grant execute on function public.count_site_step(text) to anon, authenticated;

-- For Command and Build (service role): the funnel by step over the last p_days days (Central time).
create or replace function public.site_funnel(p_days integer default 14)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(step, n), '{}'::jsonb)
  from (
    select step, sum(n)::integer as n
    from public.site_steps
    where day > (now() at time zone 'America/Chicago')::date - greatest(1, least(p_days, 365))
    group by step
  ) x;
$$;
revoke all on function public.site_funnel(integer) from public, anon, authenticated;
grant execute on function public.site_funnel(integer) to service_role;
