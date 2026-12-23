-- Plan limits are enforced for every plan (Elijah, Dec 22, 2026: "enforce the limits for every plan").
--
-- 1. plan_gate could never enforce: its variable `plan` clashed with the column `plan_entitlements.plan`
--    ("column reference plan is ambiguous"), so the first enforced call would have failed. Found by a dry run
--    against the live database before the switch was touched. The variable is now v_plan.
-- 2. Enforcement starts when billing does (app_config billing_enforced = 'true', or the clock passes
--    billing_enforce_at: Jan 1, 2027 00:00 Central). Before that every account still works free, as the app
--    already tells people ("Free until January 1").
-- 3. No free plan (Elijah, Dec 14): an account with no live subscription gets nothing included. The
--    unapplied 0028 carried the same change.
-- 4. The switch goes on.
create or replace function public.plan_gate(p_user uuid, p_action text, p_used integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  mode text := coalesce((select value from public.app_config where key = 'plans_enforced'), 'false');
  started boolean := coalesce((select value from public.app_config where key = 'billing_enforced'), 'false') = 'true'
    or now() >= coalesce((select value::timestamptz from public.app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz);
  v_plan text := public.effective_plan(p_user);
  e public.plan_entitlements%rowtype;
  reason text := null;
  allow boolean := true;
  shadow boolean := false;
  enforce boolean;
begin
  enforce := mode in ('true', 'enforce') and started;
  if not enforce and mode <> 'shadow' then
    return jsonb_build_object(
      'allow', true, 'shadow', false, 'reason', null, 'plan', v_plan,
      'zip_scans', null, 'mao', true, 'brief', true, 'checklists', true,
      'agents', true, 'scout', true, 'homebuyer_only', false
    );
  end if;
  select * into e from public.plan_entitlements pe where pe.plan = v_plan;
  if e.plan is null then
    reason := 'Unknown plan';
  elsif p_action = 'agents' and not e.agents and not e.scout and not e.morning_brief and not e.closing_checklists then
    reason := case when v_plan = 'explore' then 'Pick a plan to turn on the agents.' else 'The agents are on the Acq.Desk plans.' end;
  elsif p_action = 'mao' and not e.mao_tools then
    reason := case when v_plan = 'explore' then 'Pick a plan to use the offer tools.' else 'Offer tools are on the Acq.Desk plans.' end;
  elsif p_action = 'analysis' and e.analyses_per_day is not null and p_used >= e.analyses_per_day then
    reason := case when v_plan = 'explore' then 'Pick a plan to analyze addresses.' else 'You''ve used today''s analyses on this plan.' end;
  elsif p_action = 'saved_deal' and e.saved_deals is not null and p_used >= e.saved_deals then
    reason := case when v_plan = 'explore' then 'Pick a plan to save deals.' else 'You''ve saved the deals included in this plan.' end;
  elsif p_action = 'zip_scan' and e.zip_scans is not null and p_used >= e.zip_scans then
    reason := 'Today''s ZIP scans on this plan are used.';
  end if;
  if reason is not null and not enforce then
    shadow := true;
    insert into public.plan_shadow (user_id, action, reason) values (p_user, p_action, reason);
  elsif reason is not null then
    allow := false;
  end if;
  return jsonb_build_object(
    'allow', allow,
    'shadow', shadow,
    'reason', reason,
    'plan', v_plan,
    'zip_scans', case when enforce then e.zip_scans else null end,
    'mao', case when enforce then coalesce(e.mao_tools, false) else true end,
    'brief', case when enforce then coalesce(e.morning_brief, false) else true end,
    'checklists', case when enforce then coalesce(e.closing_checklists, false) else true end,
    'agents', case when enforce then coalesce(e.agents, false) else true end,
    'scout', case when enforce then coalesce(e.scout, false) else true end,
    'homebuyer_only', case when enforce then coalesce(e.homebuyer_only, false) else false end
  );
end;
$$;
revoke all on function public.plan_gate(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.plan_gate(uuid, text, integer) to service_role;

-- 5. Address checks have no daily limit on Acq.Desk and Acq.Desk Pro, as the pricing page says (Elijah, Dec 22:
--    "change the cap to reflect the pricing page"). The shared daily ceiling (app_config daily_analyses, 100 by
--    default) used to stop every account. It now applies only to plans that carry their own daily number
--    (Homebuyer: 7) and to accounts with no plan; a plan whose analyses_per_day is null (Acq.Desk, Acq.Desk Pro,
--    Custom, comped accounts) is never stopped by it.
create or replace function public.take_analysis(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'America/Detroit')::date;
  used integer;
  ceiling integer := coalesce((select value::integer from public.app_config where key = 'daily_analyses'), 100);
  v_plan text := public.effective_plan(p_user);
  no_limit boolean := exists (select 1 from public.plan_entitlements pe where pe.plan = v_plan and pe.analyses_per_day is null);
  gate jsonb;
begin
  select coalesce(n, 0) into used from public.usage_daily
  where user_id = p_user and day = today and kind = 'analyses';
  used := coalesce(used, 0);
  if not no_limit and (ceiling <= 0 or used >= ceiling) then
    return jsonb_build_object('allow', false, 'shadow', false, 'reason', 'You''ve used today''s analyses. They reset overnight.', 'plan', v_plan);
  end if;
  gate := public.plan_gate(p_user, 'analysis', used);
  if coalesce((gate->>'allow')::boolean, true) then
    insert into public.usage_daily as u (user_id, day, kind, n) values (p_user, today, 'analyses', 1)
    on conflict (user_id, day, kind) do update set n = u.n + 1;
  end if;
  return gate;
end;
$$;
revoke all on function public.take_analysis(uuid) from public, anon, authenticated;
grant execute on function public.take_analysis(uuid) to service_role;

update public.plan_entitlements set analyses_per_day = 0, saved_deals = 0, zip_scans = 0 where plan = 'explore';

insert into public.app_config (key, value) values ('plans_enforced', 'true')
on conflict (key) do update set value = excluded.value;
