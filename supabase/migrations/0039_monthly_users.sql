-- Count monthly users the way Zillow does (Scale Plan 10M §1; Elijah, Dec 9: "track it the way zillow tracks it").
-- Zillow reports average monthly unique users, where each browser and each device counts as its own user.
-- Public pages are counted by Cloudflare Web Analytics (no cookies; turned on in the Cloudflare dashboard).
-- The app counts here: one row per device per calendar month, keyed by the random device id the app already
-- keeps for the phone link. No IP address, no location, nothing personal beyond the account the device used.
-- Additive only: one table, one write function for signed-in users, growth_metrics() gains the counts.

create table if not exists public.app_devices_monthly (
  month date not null,               -- first day of the month, America/Chicago
  device text not null check (char_length(device) between 8 and 80),
  surface text not null check (surface in ('web', 'ios', 'android')),
  user_id uuid references auth.users (id) on delete set null,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  opens integer not null default 1,
  primary key (month, device)
);
create index if not exists app_devices_monthly_user on public.app_devices_monthly (month, user_id);
alter table public.app_devices_monthly enable row level security;
revoke all on public.app_devices_monthly from anon, authenticated;

-- Called by the app at most once a day per device (the app remembers the day). Signed-in callers only.
create or replace function public.count_app_open(p_device text, p_surface text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m date := date_trunc('month', now() at time zone 'America/Chicago')::date;
begin
  if auth.uid() is null or p_surface not in ('web', 'ios', 'android') or p_device is null or char_length(p_device) not between 8 and 80 then
    return;
  end if;
  insert into public.app_devices_monthly as d (month, device, surface, user_id)
  values (m, p_device, p_surface, auth.uid())
  on conflict (month, device) do update set last_at = now(), opens = d.opens + 1, user_id = coalesce(excluded.user_id, d.user_id);
end;
$$;
revoke all on function public.count_app_open(text, text) from public, anon;
grant execute on function public.count_app_open(text, text) to authenticated;

-- growth_metrics() from 0027, plus this month's and last month's app users (devices, Zillow-style) and
-- signed-in people. Everything 0027 returned is unchanged.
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
  first_act as (select user_id, min(at) as at from acts group by user_id),
  this_m as (select date_trunc('month', now() at time zone 'America/Chicago')::date as m),
  dev as (select d.* from public.app_devices_monthly d, this_m where d.month = this_m.m),
  dev_last as (select d.* from public.app_devices_monthly d, this_m where d.month = (this_m.m - interval '1 month')::date)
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
    'custom_requests', (select count(*) from public.custom_requests),
    -- monthly users in the app, Zillow-style: each device counts. Add Cloudflare Web Analytics' monthly unique
    -- visitors for the public site to get the headline number.
    'app_monthly_users', (select count(*) from dev),
    'app_monthly_users_by_surface', (select coalesce(jsonb_object_agg(surface, n), '{}'::jsonb) from (select surface, count(*) n from dev group by surface) x),
    'monthly_signed_in', (select count(distinct user_id) from dev where user_id is not null),
    'app_monthly_users_last_month', (select count(*) from dev_last),
    'monthly_signed_in_last_month', (select count(distinct user_id) from dev_last where user_id is not null)
  );
$$;
revoke all on function public.growth_metrics() from public, anon, authenticated;
grant execute on function public.growth_metrics() to service_role;
