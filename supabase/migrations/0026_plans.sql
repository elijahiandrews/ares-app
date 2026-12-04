-- Plan ladder (Dec 3). Not applied to production. Safe to re-run.
-- plans_enforced: false (off), shadow (log and allow), true (block).
-- Existing accounts are set to desk so turning enforcement on does not drop them to Explore.
-- New accounts default to explore. Comped accounts are treated as desk by plan_gate.

alter table public.profiles add column if not exists plan text;
update public.profiles set plan = 'desk' where plan is null;
alter table public.profiles alter column plan set default 'explore';
alter table public.profiles alter column plan set not null;
alter table public.profiles drop constraint if exists profiles_plan_check;
alter table public.profiles add constraint profiles_plan_check
  check (plan in ('explore', 'home', 'starter', 'desk', 'desk_pro', 'custom'));

insert into public.app_config (key, value) values ('plans_enforced', 'false')
on conflict (key) do nothing;
insert into public.app_config (key, value) values ('plans_show_later', 'false')
on conflict (key) do nothing;

create table if not exists public.plan_entitlements (
  plan text primary key,
  analyses_per_day integer,
  saved_deals integer,
  zip_scans integer,
  agents boolean not null,
  scout boolean not null,
  morning_brief boolean not null,
  closing_checklists boolean not null,
  mao_tools boolean not null,
  homebuyer_only boolean not null,
  priority boolean not null,
  csv_export boolean not null,
  seats integer not null,
  visible boolean not null
);
alter table public.plan_entitlements enable row level security;
revoke all on public.plan_entitlements from public, anon, authenticated;
grant select on public.plan_entitlements to authenticated;
drop policy if exists read_entitlements on public.plan_entitlements;
create policy read_entitlements on public.plan_entitlements for select to authenticated using (true);

insert into public.plan_entitlements (plan, analyses_per_day, saved_deals, zip_scans, agents, scout, morning_brief, closing_checklists, mao_tools, homebuyer_only, priority, csv_export, seats, visible)
values
  ('explore', 3, 3, 0, false, false, false, false, false, false, false, false, 1, true),
  ('home', 25, null, 2, false, true, true, true, false, true, false, false, 1, true),
  ('starter', 50, 25, 5, true, true, true, true, true, false, false, false, 1, false),
  ('desk', null, null, null, true, true, true, true, true, false, false, false, 1, true),
  ('desk_pro', null, null, null, true, true, true, true, true, false, true, true, 3, false),
  ('custom', null, null, null, true, true, true, true, true, false, true, true, 10, true)
on conflict (plan) do update set
  analyses_per_day = excluded.analyses_per_day,
  saved_deals = excluded.saved_deals,
  zip_scans = excluded.zip_scans,
  agents = excluded.agents,
  scout = excluded.scout,
  morning_brief = excluded.morning_brief,
  closing_checklists = excluded.closing_checklists,
  mao_tools = excluded.mao_tools,
  homebuyer_only = excluded.homebuyer_only,
  priority = excluded.priority,
  csv_export = excluded.csv_export,
  seats = excluded.seats,
  visible = excluded.visible;

create table if not exists public.plan_shadow (
  id bigint generated always as identity primary key,
  user_id uuid,
  action text not null,
  reason text not null,
  created_at timestamptz not null default now()
);
alter table public.plan_shadow enable row level security;
revoke all on public.plan_shadow from public, anon, authenticated;

create or replace function public.effective_plan(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce((select comped from public.profiles where id = p_user), false) then 'desk'
    when coalesce((select plan from public.profiles where id = p_user), 'explore') in ('explore', 'custom')
      then coalesce((select plan from public.profiles where id = p_user), 'explore')
    when coalesce((select status in ('active', 'trialing', 'past_due') from public.billing_accounts where user_id = p_user), false)
      then (select plan from public.profiles where id = p_user)
    else 'explore'
  end;
$$;
revoke all on function public.effective_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_plan(uuid) to service_role;

-- allow, shadow, reason, plus the entitlement flags the agents need.
create or replace function public.plan_gate(p_user uuid, p_action text, p_used integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  mode text := coalesce((select value from public.app_config where key = 'plans_enforced'), 'false');
  plan text := public.effective_plan(p_user);
  e public.plan_entitlements%rowtype;
  reason text := null;
  allow boolean := true;
  shadow boolean := false;
  enforce boolean := mode in ('true', 'enforce');
begin
  if mode not in ('shadow', 'true', 'enforce') then
    return jsonb_build_object(
      'allow', true, 'shadow', false, 'reason', null, 'plan', plan,
      'zip_scans', null, 'mao', true, 'brief', true, 'checklists', true,
      'agents', true, 'scout', true, 'homebuyer_only', false
    );
  end if;
  select * into e from public.plan_entitlements where plan_entitlements.plan = plan;
  if e.plan is null then
    reason := 'Unknown plan';
  elsif p_action = 'agents' and not e.agents and not e.scout and not e.morning_brief and not e.closing_checklists then
    reason := 'The agents are on the Home and Desk plans.';
  elsif p_action = 'mao' and not e.mao_tools then
    reason := 'Offer tools are on the Desk plan.';
  elsif p_action = 'analysis' and e.analyses_per_day is not null and p_used >= e.analyses_per_day then
    reason := 'You''ve used today''s analyses on this plan.';
  elsif p_action = 'saved_deal' and e.saved_deals is not null and p_used >= e.saved_deals then
    reason := 'You''ve saved the deals included in this plan.';
  elsif p_action = 'zip_scan' and e.zip_scans is not null and p_used >= e.zip_scans then
    reason := 'Today''s ZIP scans on this plan are used.';
  end if;
  if reason is not null and mode = 'shadow' then
    shadow := true;
    insert into public.plan_shadow (user_id, action, reason) values (p_user, p_action, reason);
  elsif reason is not null and mode in ('true', 'enforce') then
    allow := false;
  else
    reason := null;
  end if;
  return jsonb_build_object(
    'allow', allow,
    'shadow', shadow,
    'reason', reason,
    'plan', plan,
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

-- Counts today's analyses, applies the plan gate, then records the analysis when it is allowed.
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
  gate jsonb;
begin
  select coalesce(n, 0) into used from public.usage_daily
  where user_id = p_user and day = today and kind = 'analyses';
  used := coalesce(used, 0);
  if ceiling <= 0 or used >= ceiling then
    return jsonb_build_object('allow', false, 'shadow', false, 'reason', 'You''ve used today''s analyses. They reset overnight.', 'plan', public.effective_plan(p_user));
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

create or replace function public.enforce_saved_deals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  used integer;
  gate jsonb;
begin
  select count(*) into used from public.deals where user_id = new.user_id and stage <> 'dead';
  gate := public.plan_gate(new.user_id, 'saved_deal', used);
  if coalesce((gate->>'allow')::boolean, true) then
    return new;
  end if;
  raise exception 'PLAN_CAP: %', coalesce(gate->>'reason', 'This plan cannot save another deal.')
    using errcode = 'P0001';
end;
$$;
revoke all on function public.enforce_saved_deals() from public, anon, authenticated;

drop trigger if exists deals_plan_cap on public.deals;
create trigger deals_plan_cap
  before insert on public.deals
  for each row execute function public.enforce_saved_deals();

-- Home is locked to homebuyer mode.
create or replace function public.lock_homebuyer_mode()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.plan = 'home' and new.mode is distinct from 'homebuyer' then
    new.mode := 'homebuyer';
  end if;
  return new;
end;
$$;
revoke all on function public.lock_homebuyer_mode() from public, anon, authenticated;

drop trigger if exists profiles_home_lock on public.profiles;
create trigger profiles_home_lock
  before insert or update of plan, mode on public.profiles
  for each row execute function public.lock_homebuyer_mode();

-- While plans are off or in shadow, this is the 0017 rule. When plans are enforced, Explore has no agents
-- and Home keeps the scan, the brief, and the closing checklists.
create or replace function public.has_agent_access(uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  mode text := coalesce((select value from public.app_config where key = 'plans_enforced'), 'false');
  plan text;
  e public.plan_entitlements%rowtype;
begin
  if mode in ('true', 'enforce') then
    plan := public.effective_plan(uid);
    select * into e from public.plan_entitlements where plan_entitlements.plan = plan;
    return coalesce(e.agents or e.scout or e.morning_brief or e.closing_checklists, false);
  end if;
  return not (
           coalesce((select value from public.app_config where key = 'billing_enforced'), 'false') = 'true'
           or now() >= coalesce((select value::timestamptz from public.app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz)
         )
      or coalesce((select comped from public.profiles where id = uid), false)
      or coalesce((select status in ('active', 'trialing', 'past_due') from public.billing_accounts where user_id = uid), false);
end;
$$;
revoke all on function public.has_agent_access(uuid) from public, anon, authenticated;
grant execute on function public.has_agent_access(uuid) to service_role;
