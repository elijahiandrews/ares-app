-- NOT APPLIED (checked Dec 7). Its trial pieces (subscriptions.paid, mark_subscription_paid, reopen_founder_seat)
-- went live as 0031_trial_billing.sql. The Explore / Home / Custom visibility and plan_gate lines below wait on
-- Elijah's pricing decision (on hold since he closed PR #38, Dec 6). Don't apply this file as is.
-- Dec 6 pricing (Elijah): no free plan, no Home or Custom on the page, Desk Pro shown, and a 30-day free (7 days until Dec 7)
-- trial (card at checkout, one per account) on Desk and Desk Pro. Safe to re-run.

-- A subscription counts as paid once an invoice with money on it is paid. A Founder seat whose
-- subscription ends before that (a cancelled or unconverted trial) goes back to the 100 instead of lapsing.
alter table public.subscriptions add column if not exists paid boolean not null default false;

create or replace function public.mark_subscription_paid(p_subscription text)
returns void
language sql
security definer
set search_path = public
as $$
  update subscriptions set paid = true, updated_at = now() where stripe_subscription_id = p_subscription and not paid;
$$;

create or replace function public.reopen_founder_seat(p_subscription text)
returns void
language sql
security definer
set search_path = public
as $$
  update founder_seats
     set status = 'open', user_id = null, held_until = null, checkout_session_id = null, stripe_subscription_id = null, taken_at = null
   where stripe_subscription_id = p_subscription and status = 'taken';
$$;

revoke all on function public.mark_subscription_paid(text) from public, anon, authenticated;
revoke all on function public.reopen_founder_seat(text) from public, anon, authenticated;
grant execute on function public.mark_subscription_paid(text) to service_role;
grant execute on function public.reopen_founder_seat(text) to service_role;

-- The ladder on the page: Desk and Desk Pro. Explore is only the no-subscription state and includes nothing.
update public.plan_entitlements set analyses_per_day = 0, saved_deals = 0, zip_scans = 0, visible = false where plan = 'explore';
update public.plan_entitlements set visible = false where plan in ('home', 'custom');
update public.plan_entitlements set visible = true where plan = 'desk_pro';

-- Limit messages: an account with no subscription is pointed at the free trial (same wording as engine planDecision).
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
    reason := case when plan = 'explore' then 'Start your 30-day free trial to turn on the agents.' else 'The agents are on the Desk plans.' end;
  elsif p_action = 'mao' and not e.mao_tools then
    reason := case when plan = 'explore' then 'Start your 30-day free trial to use the offer tools.' else 'Offer tools are on the Desk plans.' end;
  elsif p_action = 'analysis' and e.analyses_per_day is not null and p_used >= e.analyses_per_day then
    reason := case when plan = 'explore' then 'Start your 30-day free trial to analyze addresses.' else 'You''ve used today''s analyses on this plan.' end;
  elsif p_action = 'saved_deal' and e.saved_deals is not null and p_used >= e.saved_deals then
    reason := case when plan = 'explore' then 'Start your 30-day free trial to save deals.' else 'You''ve saved the deals included in this plan.' end;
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
