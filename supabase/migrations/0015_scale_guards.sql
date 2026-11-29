-- Scale guards (Scale Plan 10k, fixes B and E): who gets the agents, daily caps on the parts that cost money,
-- and a daily cleanup so logs never grow without limit.

-- 1. WHO GETS THE AGENTS -------------------------------------------------------------------------------
-- Comped accounts always do. Until billing is switched on (app_config billing_enforced = 'true'), everyone does.
-- The billing migration replaces has_agent_access() to also allow active / past_due / trialing subscriptions.
alter table public.profiles add column if not exists comped boolean not null default false;
-- accounts that exist before launch are comped (Payments Rollout)
update public.profiles set comped = true where created_at < '2027-01-01T06:00:00Z';

-- Users can edit their own profile, but never their own comped flag: only the server sets it.
create or replace function public.keep_comped()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then new.comped := false; else new.comped := old.comped; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists keep_comped on public.profiles;
create trigger keep_comped before insert or update on public.profiles for each row execute function public.keep_comped();

insert into public.app_config (key, value) values
  ('billing_enforced', 'false'),
  ('daily_ai_drafts', '100'),   -- AI reply drafts per account per day; after that Envoy uses rules-based drafts
  ('daily_texts_out', '500')    -- texts sent per account per day; the rest wait until tomorrow
on conflict (key) do nothing;

create or replace function public.has_agent_access(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select value from public.app_config where key = 'billing_enforced'), 'false') <> 'true'
      or coalesce((select comped from public.profiles where id = uid), false);
$$;

-- The accounts the agents should work next: onboarded, with markets, waited 15+ minutes, and allowed.
create or replace function public.agents_due(n integer)
returns table (id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select p.id
  from public.profiles p
  where p.onboarded_at is not null
    and p.markets <> '{}'
    and (p.agents_ran_at is null or p.agents_ran_at < now() - interval '15 minutes')
    and public.has_agent_access(p.id)
  order by p.agents_ran_at asc nulls first
  limit greatest(1, least(n, 500));
$$;

-- 2. DAILY CAPS ---------------------------------------------------------------------------------------
create table if not exists public.usage_daily (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  kind text not null check (kind in ('ai_drafts', 'texts_out')),
  n integer not null default 0,
  primary key (user_id, day, kind)
);
alter table public.usage_daily enable row level security;
drop policy if exists "own usage" on public.usage_daily;
create policy "own usage" on public.usage_daily for select using (auth.uid() = user_id);

-- Take one unit of today's allowance (Detroit's day). True if allowed, false once the cap is reached. Atomic.
create or replace function public.use_quota(uid uuid, what text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  cap integer := coalesce((select value::integer from public.app_config where key = 'daily_' || what), 0);
  today date := (now() at time zone 'America/Detroit')::date;
  got integer;
begin
  if cap <= 0 then return false; end if;
  insert into public.usage_daily as u (user_id, day, kind, n) values (uid, today, what, 1)
  on conflict (user_id, day, kind) do update set n = u.n + 1 where u.n < cap
  returning n into got;
  return got is not null;
end;
$$;

-- Texts over the daily cap wait here instead of blocking the send queue.
alter table public.sms_messages add column if not exists hold_until timestamptz;
create index if not exists sms_messages_queued on public.sms_messages (created_at) where status = 'queued';

-- Server-only functions: not callable from the app.
revoke all on function public.has_agent_access(uuid) from public, anon, authenticated;
revoke all on function public.agents_due(integer) from public, anon, authenticated;
revoke all on function public.use_quota(uuid, text) from public, anon, authenticated;
grant execute on function public.has_agent_access(uuid) to service_role;
grant execute on function public.agents_due(integer) to service_role;
grant execute on function public.use_quota(uuid, text) to service_role;

-- 3. DAILY CLEANUP ------------------------------------------------------------------------------------
-- Keeps: deal stage history, calls, texts, emails, notes, docs and open tasks. Trims: agent chatter after 90 days,
-- finished tasks after 90 days, run logs after 30 days, usage counters after 60 days, scheduler logs after 3 days.
create or replace function public.purge_old_rows()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  events integer; runs integer; usage integer; jobs integer; http integer;
begin
  delete from public.deal_events
  where created_at < now() - interval '90 days'
    and (kind in ('scan', 'price', 'match', 'draft', 'brief', 'offer', 'alert')
         or (kind = 'followup' and done_at is not null));
  get diagnostics events = row_count;
  delete from public.agent_runs where started_at < now() - interval '30 days';
  get diagnostics runs = row_count;
  delete from public.usage_daily where day < current_date - 60;
  get diagnostics usage = row_count;
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  get diagnostics jobs = row_count;
  delete from net._http_response where created < now() - interval '1 day';
  get diagnostics http = row_count;
  return jsonb_build_object('deal_events', events, 'agent_runs', runs, 'usage_daily', usage, 'cron_log', jobs, 'http_log', http);
end;
$$;
revoke all on function public.purge_old_rows() from public, anon, authenticated;

select cron.unschedule('purge-old-rows') where exists (select 1 from cron.job where jobname = 'purge-old-rows');
select cron.schedule('purge-old-rows', '17 8 * * *', $$select public.purge_old_rows()$$); -- 3:17 AM Detroit (EST)
