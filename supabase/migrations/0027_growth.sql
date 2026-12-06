-- Growth and retention, step 1 (Dec 5, 2026; project doc "Growth and Retention Plan").
-- Read-only functions. No tables, no data changes. Safe to re-run.
--
-- my_week(): the signed-in user's last 7 days, for the "This week" card on the command center.
--   Agent work comes from agent_runs (service role only, so this is security definer and scoped to auth.uid()).
--   "Your moves" counts calls and texts logged, follow-ups done, deals moved past Lead and max offers approved.
--   Real counts only: no estimates of time saved.
-- growth_metrics(): service role only. Signups, activation, weekly active accounts, plan mix, billing status,
--   Founder seats left and the waitlist, for Command and Treasurer to watch.

create or replace function public.my_week()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as uid),
  runs as (
    select r.summary from public.agent_runs r, me
    where r.user_id = me.uid and r.started_at > now() - interval '7 days'
  ),
  ev as (
    select e.* from public.deal_events e, me
    where e.user_id = me.uid and (e.created_at > now() - interval '7 days' or e.done_at > now() - interval '7 days')
  )
  select case when (select uid from me) is null then null else jsonb_build_object(
    'since', now() - interval '7 days',
    'found',    coalesce((select sum((summary->>'scout')::numeric) from runs where jsonb_typeof(summary->'scout') = 'number'), 0),
    'valued',   coalesce((select sum((summary->>'priced')::numeric) from runs where jsonb_typeof(summary->'priced') = 'number'), 0),
    'fit',      coalesce((select sum((summary->>'fits')::numeric) from runs where jsonb_typeof(summary->'fits') = 'number'), 0),
    'added',    coalesce((select sum((summary->>'added')::numeric) from runs where jsonb_typeof(summary->'added') = 'number'), 0),
    'drafts',   coalesce((select sum((summary->>'drafts')::numeric) from runs where jsonb_typeof(summary->'drafts') = 'number'), 0),
    'briefs',   coalesce((select sum((summary->>'brief')::numeric) from runs where jsonb_typeof(summary->'brief') = 'number'), 0),
    'calls',    (select count(*) from ev where kind = 'call' and created_at > now() - interval '7 days'),
    'texts',    (select count(*) from ev where kind = 'text' and created_at > now() - interval '7 days'),
    'done',     (select count(*) from ev where kind = 'followup' and done_at > now() - interval '7 days'),
    'approved', (select count(*) from ev where kind = 'offer' and created_at > now() - interval '7 days'
                   and (body like 'Max offer approved%' or body like 'Offer range approved%')),
    'advanced', (select count(distinct deal_id) from ev where kind = 'stage' and created_at > now() - interval '7 days'
                   and body like 'Moved to%' and body not in ('Moved to Lead', 'Moved to Analyzing'))
  ) end;
$$;
revoke all on function public.my_week() from public, anon;
grant execute on function public.my_week() to authenticated;

create or replace function public.growth_metrics()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with acts as (
    -- things only a person does: calls and texts logged, follow-ups done, max offers approved
    select user_id, coalesce(done_at, created_at) as at from public.deal_events
    where kind in ('call', 'text')
       or (kind = 'followup' and done_at is not null)
       or (kind = 'offer' and (body like 'Max offer approved%' or body like 'Offer range approved%'))
  ),
  first_act as (select user_id, min(at) as at from acts group by user_id)
  select jsonb_build_object(
    'at', now(),
    'accounts', (select count(*) from public.profiles),
    'accounts_new_7d', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'onboarded', (select count(*) from public.profiles where onboarded_at is not null),
    -- activated: a first real action (call, text, follow-up done or max offer approved) within 7 days of sign-up
    'activated', (select count(*) from public.profiles p join first_act f on f.user_id = p.id
                  where f.at <= p.created_at + interval '7 days'),
    'weekly_active', (select count(distinct user_id) from acts where at > now() - interval '7 days'),
    'plans', (select coalesce(jsonb_object_agg(plan, n), '{}'::jsonb) from (select plan, count(*) n from public.profiles group by plan) x),
    'comped', (select count(*) from public.profiles where comped),
    'billing', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from public.billing_accounts group by status) x),
    'founder_seats_left', public.founder_seats_left(),
    'waitlist', (select count(*) from public.waitlist where unsubscribed_at is null),
    'waitlist_7d', (select count(*) from public.waitlist where created_at > now() - interval '7 days'),
    'waitlist_by_source', (select coalesce(jsonb_object_agg(coalesce(source, 'unknown'), n), '{}'::jsonb)
                           from (select source, count(*) n from public.waitlist group by source) x),
    'custom_requests', (select count(*) from public.custom_requests)
  );
$$;
revoke all on function public.growth_metrics() from public, anon, authenticated;
grant execute on function public.growth_metrics() to service_role;
