-- Turning plan enforcement on (0064) stopped the agents for every account: has_agent_access had the same clash
-- 0064 fixed in plan_gate (a variable named `plan` next to the column plan_entitlements.plan: "column reference
-- plan is ambiguous"), and agents_due calls it, so the agents tick answered 500. The switch was put back to
-- 'false' the same minute (one failed tick, Dec 23 06:00 UTC). 0064's dry run exercised plan_gate and
-- take_analysis but not has_agent_access or agents_due.
--
-- This fixes has_agent_access and gives it the same start as plan_gate: before billing starts
-- (billing_enforced = 'true', or the clock passes billing_enforce_at) every account has access, as the app tells
-- people. After that, with plans enforced, access follows the account's plan; with the switch off it is the
-- old rule (comped, or a live subscription). Then the switch goes back on.
create or replace function public.has_agent_access(uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  mode text := coalesce((select value from public.app_config where key = 'plans_enforced'), 'false');
  started boolean := coalesce((select value from public.app_config where key = 'billing_enforced'), 'false') = 'true'
    or now() >= coalesce((select value::timestamptz from public.app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz);
  v_plan text;
  e public.plan_entitlements%rowtype;
begin
  if not started then
    return true;
  end if;
  if mode in ('true', 'enforce') then
    v_plan := public.effective_plan(uid);
    select * into e from public.plan_entitlements pe where pe.plan = v_plan;
    return coalesce(e.agents or e.scout or e.morning_brief or e.closing_checklists, false);
  end if;
  return coalesce((select comped from public.profiles where id = uid), false)
      or coalesce((select status in ('active', 'trialing', 'past_due') from public.billing_accounts where user_id = uid), false);
end;
$$;
revoke all on function public.has_agent_access(uuid) from public, anon, authenticated;
grant execute on function public.has_agent_access(uuid) to service_role;

insert into public.app_config (key, value) values ('plans_enforced', 'true')
on conflict (key) do update set value = excluded.value;
