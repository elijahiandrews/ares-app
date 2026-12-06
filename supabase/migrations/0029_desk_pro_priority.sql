-- Desk Pro (Dec 6, Elijah: "begin building the desk pro features"). Part 1: priority runs, and the
-- signed-in user's own plan for the app (CSV export is shown on plans that include it). Safe to re-run.

-- Comped (internal) accounts get every feature, so they see Desk Pro tools too.
create or replace function public.effective_plan(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce((select comped from public.profiles where id = p_user), false) then 'desk_pro'
    when coalesce((select plan from public.profiles where id = p_user), 'explore') in ('explore', 'custom')
      then coalesce((select plan from public.profiles where id = p_user), 'explore')
    when coalesce((select status in ('active', 'trialing', 'past_due') from public.billing_accounts where user_id = p_user), false)
      then (select plan from public.profiles where id = p_user)
    else 'explore'
  end;
$$;
revoke all on function public.effective_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_plan(uuid) to service_role;

-- Priority: Desk Pro accounts are checked on every tick while they have work (others every 15 minutes),
-- after 1 idle hour (others 3), go first in each tick, and their houses are valued first.
create or replace function public.has_priority(p_user uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select priority from public.plan_entitlements where plan = public.effective_plan(p_user)), false);
$$;
revoke all on function public.has_priority(uuid) from public, anon, authenticated;
grant execute on function public.has_priority(uuid) to service_role;

create or replace function public.agents_due(n integer)
returns table (id uuid)
language sql stable security definer set search_path = public as $$
  with detroit as (select (now() at time zone 'America/Detroit') as t),
  pro as (select p.id, public.has_priority(p.id) as fast from public.profiles p where p.onboarded_at is not null and p.markets <> '{}')
  select p.id
  from public.profiles p join pro on pro.id = p.id, detroit
  where (p.agents_ran_at is null or p.agents_ran_at < now() - case when pro.fast then interval '9 minutes' else interval '15 minutes' end)
    and public.has_agent_access(p.id)
    and (
      p.agents_ran_at is null
      or p.agents_ran_at < now() - case when pro.fast then interval '1 hour' else interval '3 hours' end
      or p.scout_ran_at is null or p.scout_ran_at < now() - interval '20 hours'
      or (extract(hour from detroit.t) >= 6 and extract(hour from detroit.t) < 12
          and (p.brief_on is null or p.brief_on < detroit.t::date))
      or exists (select 1 from public.leads l where l.user_id = p.id and l.priced_at is null and l.status in ('new','saved'))
      or exists (select 1 from public.leads l where l.user_id = p.id and l.fits_box is true and l.status in ('new','saved') and l.priced_at is not null and l.max_offer > 0)
      or exists (select 1 from public.sms_threads t where t.user_id = p.id and t.unread > 0 and not t.opted_out)
      or exists (select 1 from public.deals d where d.user_id = p.id
                   and d.stage in ('lead','analyzing','offer_sent','under_contract','marketing','assigned','at_title')
                   and (d.priced_at is null or d.priced_at < now() - interval '7 days'
                        or (d.answer is null and d.priced_at < now() - interval '1 hour')))
    )
  order by pro.fast desc, p.agents_ran_at asc nulls first
  limit greatest(1, least(n, 500));
$$;
revoke all on function public.agents_due(integer) from public, anon, authenticated;
grant execute on function public.agents_due(integer) to service_role;

create or replace function public.parcels_to_value(n integer)
returns table (parcel_id text, address text, zip text, waiting integer)
language sql stable security definer set search_path = public as $$
  with ok as (select p.id, public.has_priority(p.id) as fast from public.profiles p where public.has_agent_access(p.id))
  select l.parcel_id, min(l.address), min(l.zip), count(*)::integer
  from public.leads l
  join ok on ok.id = l.user_id
  where l.priced_at is null and l.status in ('new','saved') and l.parcel_id <> ''
    and not exists (select 1 from public.parcel_values v where v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days')
    and not exists (select 1 from public.parcel_value_tries t where t.parcel_id = l.parcel_id and t.tried_at > now() - interval '2 hours')
  group by l.parcel_id
  order by bool_or(ok.fast) desc, max(l.score) desc, count(*) desc
  limit greatest(0, least(n, 500));
$$;
revoke all on function public.parcels_to_value(integer) from public, anon, authenticated;
grant execute on function public.parcels_to_value(integer) to service_role;

-- What the app shows: the signed-in user's plan and its feature flags (their own row only).
create or replace function public.my_plan()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('plan', e.plan, 'csv_export', e.csv_export, 'priority', e.priority, 'seats', e.seats)
  from public.plan_entitlements e
  where e.plan = public.effective_plan(auth.uid());
$$;
revoke all on function public.my_plan() from public, anon;
grant execute on function public.my_plan() to authenticated;
