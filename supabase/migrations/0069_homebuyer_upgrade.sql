-- Two plan gaps found while checking the version switch (Elijah, Dec 23, 2026: fix both).
--
-- 1. Homebuyers could never move up. profiles.plan keeps the last plan paid for, and lock_homebuyer_mode() (0026) held
--    the account in homebuyer mode for as long as it said 'home', even after that plan ended; checkout sells Acq.Desk
--    only to the other two modes. Now the hold lasts only while the Homebuyer subscription does (a paused one included,
--    because it picks up again).
create or replace function public.lock_homebuyer_mode()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.plan = 'home' and new.mode is distinct from 'homebuyer' and not coalesce(new.comped, false)
     and exists (
       select 1 from public.billing_accounts b
       where b.user_id = new.id and b.status in ('active', 'trialing', 'past_due', 'paused')
     ) then
    new.mode := 'homebuyer';
  end if;
  return new;
end;
$$;
revoke all on function public.lock_homebuyer_mode() from public, anon, authenticated;

-- 2. The cash buyer list had no plan check: any signed-in account could read it. It comes with Acq.Desk (plans with
--    mao_tools; comped accounts count as Acq.Desk), from the moment plan limits start, the same start as plan_gate (0064).
--    Until then every account sees it, as the app says. Local names never match a column they filter on (see 0065).
create or replace function public.desk_sees_buyers(p_desk uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mode text := coalesce((select value from public.app_config where key = 'plans_enforced'), 'false');
  v_started boolean := coalesce((select value from public.app_config where key = 'billing_enforced'), 'false') = 'true'
    or now() >= coalesce((select value::timestamptz from public.app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz);
begin
  if p_desk is null then return false; end if;
  if v_mode not in ('true', 'enforce') or not v_started then return true; end if;
  return coalesce((select pe.mao_tools from public.plan_entitlements pe where pe.plan = public.effective_plan(p_desk)), false);
end;
$$;
revoke all on function public.desk_sees_buyers(uuid) from public, anon, authenticated;
grant execute on function public.desk_sees_buyers(uuid) to service_role;

-- the caller's own desk, for the row-level security policy
create or replace function public.i_see_buyers()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.desk_sees_buyers(public.my_desk());
$$;
revoke all on function public.i_see_buyers() from public, anon;
grant execute on function public.i_see_buyers() to authenticated, service_role;

drop policy if exists "signed-in users read market buyers" on public.market_buyers;
drop policy if exists "desks with Acq.Desk read market buyers" on public.market_buyers;
create policy "desks with Acq.Desk read market buyers" on public.market_buyers
  for select to authenticated using ((select public.i_see_buyers()));
