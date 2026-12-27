-- A real job queue for the agents (Elijah, 2026-12-26: "replace the 10-minute batch with a real job queue, run
-- accounts only when something changed, and get automatic values working for every state").
--
-- Before: cron `agents-tick` started every account that might have work every 10 minutes, and `value-parcels` ran beside
-- it. In the 24 hours before this was written, 3 accounts used 167 runs and 12,459 seconds, most of it asking a county
-- server that was down the same question again.
--
-- Now: one row per piece of work in `agent_jobs`.
--   account    run one account's agents. Queued by triggers when something the agents act on changes, and by the clock
--              for what is due at a time (the daily scan, the morning brief, a deal's weekly re-check). After every run
--              the account's next due time is worked out and one job waits for it. Nothing due = nothing runs.
--   value_zip  value the houses accounts are waiting on in one ZIP, once for everyone (`parcel_values`).
-- At most one waiting and one working job per account or ZIP: ten changes in a minute are one run, and a change made
-- during a run gets its own run after it. Jobs are leased: if a worker dies, the job comes back. Failures wait 5
-- minutes, doubling to 6 hours; a change by the user runs it at once.
--
-- The dispatcher looks every minute in SQL and calls the `agents` function only when a job is ready. It still sends
-- {"action":"tick"}, which the function deployed before this also understands, so either order of deploy works and
-- `agents_due` stays for rolling back. Server only: row-level security on, no policies.

create table if not exists public.agent_jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('account', 'value_zip')),
  key text not null check (key <> ''),
  state text not null default 'waiting' check (state in ('waiting', 'working', 'done', 'failed')),
  priority smallint not null default 0,
  run_at timestamptz not null default now(),
  reasons text[] not null default '{}',
  attempts integer not null default 0,        -- runs in a row that failed or got nowhere, before this one
  leased_until timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  result jsonb,
  error text
);
create unique index if not exists agent_jobs_one_waiting on public.agent_jobs (kind, key) where state = 'waiting';
create unique index if not exists agent_jobs_one_working on public.agent_jobs (kind, key) where state = 'working';
create index if not exists agent_jobs_ready on public.agent_jobs (run_at) where state = 'waiting';
create index if not exists agent_jobs_finished on public.agent_jobs (finished_at) where state in ('done', 'failed');
alter table public.agent_jobs enable row level security;
revoke all on public.agent_jobs from anon, authenticated;
grant all on public.agent_jobs to service_role;

-- When Scout last finished each ZIP, so a scan cut short carries on instead of starting over.
create table if not exists public.scout_scans (
  user_id uuid not null references public.profiles(id) on delete cascade,
  zip text not null,
  scanned_at timestamptz not null default now(),
  primary key (user_id, zip)
);
alter table public.scout_scans enable row level security;
revoke all on public.scout_scans from anon, authenticated;
grant all on public.scout_scans to service_role;
-- accounts whose last full scan is recent don't need another one just because the table is new
insert into public.scout_scans (user_id, zip, scanned_at)
select p.id, z, p.scout_ran_at from public.profiles p, unnest(p.markets) z where p.scout_ran_at is not null
on conflict do nothing;

insert into public.app_config (key, value) values
  ('agent_jobs_at_once', '50'),     -- account runs working at the same time
  ('value_jobs_at_once', '3')       -- ZIPs being valued at the same time (the counties' servers are the limit)
on conflict (key) do nothing;

-- ---------- queue ----------
create or replace function public.queue_wait(p_attempts integer) returns interval
language sql immutable set search_path = public as $$
  select least(interval '6 hours', interval '5 minutes' * power(2, greatest(0, least(p_attempts, 12) - 1)));
$$;

create or replace function public.enqueue_agent_job(p_kind text, p_key text, p_reason text, p_run_at timestamptz default now(), p_attempts integer default 0)
returns void language sql volatile security definer set search_path = public as $$
  insert into public.agent_jobs as j (kind, key, reasons, run_at, attempts, priority)
  values (p_kind, p_key, array[p_reason], p_run_at, p_attempts,
          case when p_kind = 'account' and public.desk_priority(p_key::uuid) then 1 else 0 end)
  on conflict (kind, key) where state = 'waiting' do update set
    run_at = least(j.run_at, excluded.run_at),
    attempts = greatest(j.attempts, excluded.attempts),
    priority = greatest(j.priority, excluded.priority),
    reasons = case when p_reason = any(j.reasons) or cardinality(j.reasons) >= 10 then j.reasons else j.reasons || p_reason end;
$$;

-- When an account next has something to do. `p_hold`: work that just failed, or that waits on a county, not before then.
create or replace function public.account_next_due(p_user uuid, p_hold timestamptz default now())
returns timestamptz language sql stable security definer set search_path = public as $$
  with p as (select * from public.profiles where id = p_user and onboarded_at is not null and markets <> '{}'),
  morning as (  -- 6 AM Detroit today; accounts are spread over the first 20 minutes
    select (date_trunc('day', now() at time zone 'America/Detroit') + interval '6 hours') at time zone 'America/Detroit'
           + (abs(hashtext(p_user::text)::bigint) % 1200) * interval '1 second' as at
  ),
  adds as (  -- Offer's deals of the last 24 hours (engine PIPELINE_ADDS_PER_DAY = 5)
    select count(*) as n, min(created_at) as first from public.deal_events
    where user_id = p_user and agent = 'offer' and kind = 'stage' and created_at > now() - interval '24 hours'
  )
  select min(x.at) from (
    -- the morning run: the brief, and reminders that depend on the day
    select case when p.agents_ran_at < m.at and now() >= m.at then greatest(now(), p_hold)
                when now() < m.at then m.at else m.at + interval '1 day' end as at from p, morning m
    union all  -- Scout: each ZIP once a day
    select greatest(p_hold, coalesce(s.scanned_at + interval '20 hours', now()))
      from p, unnest(p.markets[1:10]) z left join public.scout_scans s on s.user_id = p_user and s.zip = z
    union all  -- leads this run can price: Detroit's, or any house already valued for someone
    select p_hold from p where exists (
      select 1 from public.leads l where l.user_id = p_user and l.priced_at is null and l.status in ('new', 'saved')
        and (coalesce(l.zip, '482') like '482%'
             or exists (select 1 from public.parcel_values v where v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days')))
    union all  -- fitting leads waiting for a place in the pipeline
    select case when a.n < 5 then p_hold else greatest(p_hold, a.first + interval '24 hours') end from p, adds a where exists (
      select 1 from public.leads l where l.user_id = p_user and l.fits_box is true and l.status in ('new', 'saved') and l.priced_at is not null and l.max_offer > 0)
    union all  -- a text nobody has drafted an answer to
    select p_hold from p where exists (
      select 1 from public.sms_threads t where t.user_id = p_user and t.unread > 0 and not t.opted_out
        and (select m.direction from public.sms_messages m where m.thread_id = t.id and m.status <> 'cancelled' order by m.created_at desc limit 1) = 'in')
    union all  -- active deals: never priced, without their county sales for a day, or a week old
    select greatest(p_hold, min(case when d.priced_at is null then now() when d.answer is null then d.priced_at + interval '1 day' else d.priced_at + interval '7 days' end))
      from p join public.deals d on d.user_id = p_user
      where d.stage in ('lead', 'analyzing', 'offer_sent', 'under_contract', 'marketing', 'assigned', 'at_title')
      having count(*) > 0
  ) x;
$$;

-- Houses in one ZIP that accounts are waiting on (the ZIP slice of parcels_to_value).
create or replace function public.zip_to_value(p_zip text, n integer)
returns table (parcel_id text, address text, zip text, waiting integer)
language sql stable security definer set search_path = public as $$
  select l.parcel_id, min(l.address), min(l.zip), count(*)::integer
  from public.leads l
  where l.zip = p_zip and l.priced_at is null and l.status in ('new', 'saved') and l.parcel_id <> ''
    and public.has_agent_access(l.user_id)
    and not exists (select 1 from public.parcel_values v where v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days')
    and not exists (select 1 from public.parcel_value_tries t where t.parcel_id = l.parcel_id and t.tried_at > now() - interval '2 hours')
  group by l.parcel_id order by max(l.score) desc, count(*) desc
  limit greatest(0, least(n, 500));
$$;
create index if not exists leads_unpriced_zip on public.leads (zip) where priced_at is null and status in ('new', 'saved');

-- Values by town (New Jersey's sales have no ZIP) and by a house's own sale read market_sales by parcel id.
create index if not exists market_sales_parcel on public.market_sales (market, parcel_id text_pattern_ops);

-- The end of a job, and what comes after it. `p_trouble`: the run finished but a county didn't answer. `p_progress`:
-- it got something done. Only a job that is still working can be finished, so a late worker changes nothing.
create or replace function public.finish_agent_job(p_id bigint, p_ok boolean, p_trouble boolean default false, p_progress boolean default true, p_result jsonb default null, p_error text default null)
returns timestamptz language plpgsql volatile security definer set search_path = public as $$
declare
  j public.agent_jobs%rowtype;
  tries integer;
  hold timestamptz;
  next_at timestamptz;
  z text;
begin
  update public.agent_jobs set state = case when p_ok then 'done' else 'failed' end, finished_at = now(), leased_until = null,
         result = p_result, error = left(p_error, 500)
   where id = p_id and state = 'working' returning * into j;
  if not found then return null; end if;
  tries := case when p_ok and p_progress and not p_trouble then 0 else j.attempts + 1 end;
  hold := now() + case when tries = 0 then interval '0' else public.queue_wait(tries) end;

  if j.kind = 'account' then
    if not exists (select 1 from public.profiles where id = j.key::uuid) then return null; end if;
    next_at := public.account_next_due(j.key::uuid, hold);
    if not p_ok then next_at := least(coalesce(next_at, hold), hold); end if;
    if next_at is not null then
      perform public.enqueue_agent_job('account', j.key, 'schedule', next_at, tries);
    end if;
    -- houses this run left unvalued are valued by ZIP, once for every account
    for z in select distinct l.zip from public.leads l
              where l.user_id = j.key::uuid and l.priced_at is null and l.status in ('new', 'saved') and l.zip ~ '^\d{5}$'
                and not exists (select 1 from public.parcel_values v where v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days')
    loop
      -- a ZIP already waiting out a failure keeps its place
      if not exists (select 1 from public.agent_jobs w where w.kind = 'value_zip' and w.key = z and w.state in ('waiting', 'working')) then
        perform public.enqueue_agent_job('value_zip', z, 'houses waiting');
      end if;
    end loop;
  else
    if exists (select 1 from public.zip_to_value(j.key, 1)) then
      next_at := hold;
      perform public.enqueue_agent_job('value_zip', j.key, 'more houses', next_at, tries);
    elsif exists (select 1 from public.leads l join public.parcel_value_tries t on t.parcel_id = l.parcel_id
                   where l.zip = j.key and l.priced_at is null and l.status in ('new', 'saved')) then
      next_at := greatest(hold, now() + interval '2 hours'); -- the county didn't answer for these: zip_to_value offers them again then
      perform public.enqueue_agent_job('value_zip', j.key, 'try again', next_at, tries);
    end if;
    if p_progress then
      perform public.enqueue_agent_job('account', u.user_id::text, 'values ready')
        from (select distinct l.user_id from public.leads l join public.parcel_values v on v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days'
               where l.zip = j.key and l.priced_at is null and l.status in ('new', 'saved')) u;
    end if;
  end if;
  return next_at;
end;
$$;

-- Hand out ready jobs, most urgent first. One caller at a time; a job whose worker disappeared goes back in line first.
create or replace function public.claim_agent_jobs(p_n integer default 50, p_lease_seconds integer default 200)
returns table (id bigint, kind text, key text, attempts integer, reasons text[])
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
declare
  lost bigint;
  cap_accounts integer := coalesce((select value::integer from public.app_config where key = 'agent_jobs_at_once'), 50);
  cap_values integer := coalesce((select value::integer from public.app_config where key = 'value_jobs_at_once'), 3);
begin
  perform pg_advisory_xact_lock(hashtext('claim_agent_jobs'));
  for lost in select w.id from public.agent_jobs w where w.state = 'working' and w.leased_until < now() loop
    perform public.finish_agent_job(lost, false, true, false, null, 'the worker stopped before it finished');
  end loop;
  return query
  with busy as (select w.kind, count(*) as n from public.agent_jobs w where w.state = 'working' group by w.kind),
  ready as (
    select w.id, w.kind, w.priority, w.run_at,
           row_number() over (partition by w.kind order by w.priority desc, w.run_at) as place
    from public.agent_jobs w
    where w.state = 'waiting' and w.run_at <= now()
      and not exists (select 1 from public.agent_jobs b where b.state = 'working' and b.kind = w.kind and b.key = w.key)
  ),
  picked as (
    select r.id from ready r left join busy b on b.kind = r.kind
    where r.place <= case r.kind when 'account' then cap_accounts else cap_values end - coalesce(b.n, 0)
    order by r.priority desc, r.run_at limit greatest(0, least(p_n, 200))
  )
  update public.agent_jobs w set state = 'working', started_at = now(), leased_until = now() + make_interval(secs => p_lease_seconds)
    from picked where w.id = picked.id
  returning w.id, w.kind, w.key, w.attempts, w.reasons;
end;
$$;

-- "Run agents now": take the account's place in line and start it at once. Null when it is already working.
create or replace function public.start_account_job(p_user uuid, p_lease_seconds integer default 200)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare v bigint;
begin
  perform pg_advisory_xact_lock(hashtext('claim_agent_jobs'));
  if exists (select 1 from public.agent_jobs where kind = 'account' and key = p_user::text and state = 'working' and leased_until > now()) then return null; end if;
  update public.agent_jobs set state = 'failed', finished_at = now(), leased_until = null, error = 'the worker stopped before it finished'
   where kind = 'account' and key = p_user::text and state = 'working';
  perform public.enqueue_agent_job('account', p_user::text, 'run now');
  update public.agent_jobs set state = 'working', started_at = now(), leased_until = now() + make_interval(secs => p_lease_seconds)
   where kind = 'account' and key = p_user::text and state = 'waiting' returning id into v;
  return v;
end;
$$;

-- ---------- what counts as a change ----------
-- The agents' own writes don't: they are made with the service role while the account's job is working, and the end of
-- the run looks at what is left anyway. Everything else (the user, a teammate, an inbound text, a voice order) does.
create or replace function public.account_changed(p_user uuid, p_reason text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  if coalesce(auth.role(), '') = 'service_role'
     and exists (select 1 from public.agent_jobs where kind = 'account' and key = p_user::text and state = 'working') then return; end if;
  if not exists (select 1 from public.profiles where id = p_user and onboarded_at is not null and markets <> '{}') then return; end if;
  perform public.enqueue_agent_job('account', p_user::text, p_reason);
exception when others then
  -- the user's own save must never fail because of the queue
  raise warning 'account_changed: %', sqlerrm;
end;
$$;

create or replace function public.on_rows_changed() returns trigger language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  for u in select distinct user_id from changed loop perform public.account_changed(u, tg_argv[0]); end loop;
  return null;
end;
$$;
create or replace function public.on_leads_updated() returns trigger language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  for u in select distinct n.user_id from changed n join before o on o.id = n.id
            where n.status in ('new', 'saved')
              and ((n.priced_at is null and o.priced_at is not null) or (n.fits_box is true and o.fits_box is distinct from true)
                   or (o.status not in ('new', 'saved')))
  loop perform public.account_changed(u, 'leads'); end loop;
  return null;
end;
$$;
create or replace function public.on_row_changed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.account_changed(new.user_id, tg_argv[0]);
  return null;
end;
$$;
create or replace function public.on_profile_changed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- a ZIP taken off the buy box and put back is scanned again
  delete from public.scout_scans s where s.user_id = new.id and not (s.zip = any(new.markets));
  perform public.account_changed(new.id, 'buy box');
  return null;
end;
$$;

drop trigger if exists agents_leads_added on public.leads;
create trigger agents_leads_added after insert on public.leads referencing new table as changed for each statement execute function public.on_rows_changed('leads');
drop trigger if exists agents_leads_updated on public.leads;
create trigger agents_leads_updated after update on public.leads referencing old table as before new table as changed for each statement execute function public.on_leads_updated();
drop trigger if exists agents_deals_added on public.deals;
create trigger agents_deals_added after insert on public.deals referencing new table as changed for each statement execute function public.on_rows_changed('deals');
drop trigger if exists agents_deal_changed on public.deals;
create trigger agents_deal_changed after update of stage, contract_path, offer_price, contract_price, assignment_price, assigned_buyer, priced_at on public.deals
  for each row when ((old.stage, old.contract_path, old.offer_price, old.contract_price, old.assignment_price, old.assigned_buyer) is distinct from
                     (new.stage, new.contract_path, new.offer_price, new.contract_price, new.assignment_price, new.assigned_buyer)
                     or (new.priced_at is null and old.priced_at is not null))
  execute function public.on_row_changed('deals');
drop trigger if exists agents_people_added on public.deal_parties;
create trigger agents_people_added after insert on public.deal_parties referencing new table as changed for each statement execute function public.on_rows_changed('people');
drop trigger if exists agents_contacts_added on public.buyer_contacts;
create trigger agents_contacts_added after insert on public.buyer_contacts referencing new table as changed for each statement execute function public.on_rows_changed('contacts');
drop trigger if exists agents_text_added on public.sms_threads;
create trigger agents_text_added after insert on public.sms_threads for each row when (new.unread > 0) execute function public.on_row_changed('text');
drop trigger if exists agents_text_in on public.sms_threads;
create trigger agents_text_in after update of unread on public.sms_threads for each row when (new.unread > old.unread) execute function public.on_row_changed('text');
drop trigger if exists agents_profile_added on public.profiles;
create trigger agents_profile_added after insert on public.profiles for each row when (new.onboarded_at is not null) execute function public.on_profile_changed();
drop trigger if exists agents_profile_changed on public.profiles;
create trigger agents_profile_changed after update of markets, onboarded_at, mode, strategy, buyer_percent_of_arv, min_fee, price_min, price_max, max_budget,
    sqft_min, sqft_max, year_built_min, rehab_light, rehab_medium, rehab_heavy, comped, plan on public.profiles
  for each row when (new.onboarded_at is not null and
    (old.markets, old.onboarded_at, old.mode, old.strategy, old.buyer_percent_of_arv, old.min_fee, old.price_min, old.price_max, old.max_budget,
     old.sqft_min, old.sqft_max, old.year_built_min, old.rehab_light, old.rehab_medium, old.rehab_heavy, old.comped, old.plan) is distinct from
    (new.markets, new.onboarded_at, new.mode, new.strategy, new.buyer_percent_of_arv, new.min_fee, new.price_min, new.price_max, new.max_budget,
     new.sqft_min, new.sqft_max, new.year_built_min, new.rehab_light, new.rehab_medium, new.rehab_heavy, new.comped, new.plan))
  execute function public.on_profile_changed();

-- ---------- the clock ----------
create or replace function public.dispatch_agent_jobs() returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  -- once an hour: an account with no job in line (new, or lost some other way) gets one
  if extract(minute from now()) = 0 then
    perform public.enqueue_agent_job('account', p.id::text, 'schedule', coalesce(public.account_next_due(p.id), now()))
      from public.profiles p where p.onboarded_at is not null and p.markets <> '{}'
       and not exists (select 1 from public.agent_jobs j where j.kind = 'account' and j.key = p.id::text and j.state in ('waiting', 'working'));
  end if;
  if not exists (select 1 from public.agent_jobs where (state = 'waiting' and run_at <= now()) or (state = 'working' and leased_until < now())) then
    return false;
  end if;
  perform net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/agents',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 150000
  );
  return true;
end;
$$;

create or replace function public.purge_agent_jobs() returns void language sql security definer set search_path = public as $$
  delete from public.agent_jobs where state in ('done', 'failed') and finished_at < now() - interval '7 days';
  delete from public.parcel_value_tries where tried_at < now() - interval '1 day';
$$;

-- How the queue is doing, in one row (server only).
create or replace view public.agent_queue_health with (security_invoker = true) as
  select count(*) filter (where state = 'waiting' and run_at <= now()) as ready,
         count(*) filter (where state = 'waiting' and run_at > now()) as scheduled,
         count(*) filter (where state = 'working') as working,
         coalesce(extract(epoch from now() - min(run_at) filter (where state = 'waiting' and run_at <= now())), 0)::integer as oldest_ready_seconds,
         count(*) filter (where state = 'done' and finished_at > now() - interval '24 hours') as done_24h,
         count(*) filter (where state = 'failed' and finished_at > now() - interval '24 hours') as failed_24h
  from public.agent_jobs;
revoke all on public.agent_queue_health from public, anon, authenticated;
grant select on public.agent_queue_health to service_role;

revoke all on function public.queue_wait(integer), public.enqueue_agent_job(text, text, text, timestamptz, integer), public.account_next_due(uuid, timestamptz),
  public.zip_to_value(text, integer), public.finish_agent_job(bigint, boolean, boolean, boolean, jsonb, text), public.claim_agent_jobs(integer, integer),
  public.start_account_job(uuid, integer), public.account_changed(uuid, text), public.on_rows_changed(), public.on_leads_updated(), public.on_row_changed(),
  public.on_profile_changed(), public.dispatch_agent_jobs(), public.purge_agent_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_agent_job(text, text, text, timestamptz, integer), public.account_next_due(uuid, timestamptz),
  public.zip_to_value(text, integer), public.finish_agent_job(bigint, boolean, boolean, boolean, jsonb, text), public.claim_agent_jobs(integer, integer),
  public.start_account_job(uuid, integer) to service_role;

-- every working account starts with one job
select public.enqueue_agent_job('account', p.id::text, 'queue started') from public.profiles p where p.onboarded_at is not null and p.markets <> '{}';

select cron.unschedule(jobname) from cron.job where jobname in ('agents-tick', 'value-parcels', 'agent-jobs', 'agent-jobs-purge');
select cron.schedule('agent-jobs', '* * * * *', 'select public.dispatch_agent_jobs()');
select cron.schedule('agent-jobs-purge', '27 8 * * *', 'select public.purge_agent_jobs()');
