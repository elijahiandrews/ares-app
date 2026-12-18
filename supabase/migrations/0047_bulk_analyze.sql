-- Bulk analyze (Acq.Desk Pro, Elijah 2026-12-16: "build all of that and I want more"). Builds on 0046 (desk_can_write).
--
-- Paste or upload a list of addresses; every house gets the same answer as a single analysis (value range from dated
-- county sales, repairs, max offer from the desk's buy box, the Analyst's verdict, cash buyers nearby). The work runs
-- in the background so a long list never times out: cron `bulk-work` (every minute) calls `lookup` {action: bulk_work},
-- which claims a batch of rows (bulk_claim), values each one and saves it (bulk_save). Each row keeps the full answer,
-- so tapping it shows the sales behind every number and "Add to pipeline" makes a normal deal from it.
--
-- Who gets it: plans with bulk_rows > 0 (Acq.Desk Pro 500 rows a run, Custom 2,000; comped accounts as Pro). A desk can
-- start up to two runs' worth of rows a day. Viewers can't start runs. Rows are the desk's (my_desk()), so the owner
-- and teammates see the same runs. Runs and their rows are deleted after 90 days.

alter table public.plan_entitlements add column if not exists bulk_rows integer not null default 0;
update public.plan_entitlements set bulk_rows = 500 where plan = 'desk_pro';
update public.plan_entitlements set bulk_rows = 2000 where plan = 'custom';

create or replace function public.desk_bulk_rows(p_owner uuid)
returns integer language sql stable security definer set search_path = public as $$
  select case
    when coalesce((select comped from public.profiles where id = p_owner), false) then 500
    else coalesce((select bulk_rows from public.plan_entitlements where plan = public.effective_plan(p_owner)), 0)
  end;
$$;
revoke all on function public.desk_bulk_rows(uuid) from public, anon, authenticated;
grant execute on function public.desk_bulk_rows(uuid) to service_role;

create table if not exists public.bulk_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  name text not null default 'List',
  rehab_level text not null default 'medium' check (rehab_level in ('light', 'medium', 'heavy')),
  total integer not null default 0,
  done integer not null default 0,
  failed integer not null default 0,
  status text not null default 'queued' check (status in ('queued', 'working', 'done')),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists bulk_runs_desk on public.bulk_runs (user_id, created_at desc);

create table if not exists public.bulk_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.bulk_runs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  n integer not null,
  address text not null,
  zip text,
  status text not null default 'queued' check (status in ('queued', 'working', 'done', 'failed')),
  attempts integer not null default 0,
  claimed_at timestamptz,
  result jsonb,
  answer jsonb,
  error text,
  deal_id uuid references public.deals(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists bulk_items_run on public.bulk_items (run_id, n);
create index if not exists bulk_items_queue on public.bulk_items (status, claimed_at) where status in ('queued', 'working');

alter table public.bulk_runs enable row level security;
alter table public.bulk_items enable row level security;
revoke all on public.bulk_runs, public.bulk_items from anon, authenticated;
grant select, delete on public.bulk_runs to authenticated;
grant select on public.bulk_items to authenticated;
grant update (deal_id) on public.bulk_items to authenticated;

drop policy if exists "desk reads its runs" on public.bulk_runs;
create policy "desk reads its runs" on public.bulk_runs for select to authenticated using (user_id = (select public.my_desk()));
drop policy if exists "desk deletes its runs" on public.bulk_runs;
create policy "desk deletes its runs" on public.bulk_runs for delete to authenticated
  using (user_id = (select public.my_desk()) and (select public.desk_can_write()));
drop policy if exists "desk reads its rows" on public.bulk_items;
create policy "desk reads its rows" on public.bulk_items for select to authenticated using (user_id = (select public.my_desk()));
drop policy if exists "desk links a row to its deal" on public.bulk_items;
create policy "desk links a row to its deal" on public.bulk_items for update to authenticated
  using (user_id = (select public.my_desk()) and (select public.desk_can_write()))
  with check (user_id = (select public.my_desk()));

-- Start a run: p_rows = [{address, zip}], already read by the app (engine parseAddressList). Returns {id, total}.
create or replace function public.start_bulk(p_rows jsonb, p_name text default null, p_level text default 'medium')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  desk uuid;
  cap integer;
  today integer;
  n integer;
  run uuid;
  lvl text := case when p_level in ('light', 'heavy') then p_level else 'medium' end;
begin
  if me is null then raise exception 'Sign in again.'; end if;
  if not public.desk_can_write() then raise exception 'Viewers can''t start a bulk analysis. Ask the owner to make you Acquisitions.'; end if;
  desk := public.my_desk();
  cap := public.desk_bulk_rows(desk);
  if cap <= 0 then raise exception 'Bulk analyze comes with Acq.Desk Pro.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Send a list of addresses.'; end if;
  n := jsonb_array_length(p_rows);
  if n = 0 then raise exception 'Add at least one address.'; end if;
  if n > cap then raise exception 'Your plan analyzes up to % addresses a run. This list has %.', cap, n; end if;
  perform 1 from public.profiles where id = desk for update; -- one start at a time per desk
  select coalesce(sum(total), 0) into today from public.bulk_runs where user_id = desk and created_at > now() - interval '24 hours';
  if today + n > cap * 2 then
    raise exception 'That''s more than % addresses in 24 hours. % left today.', cap * 2, greatest(0, cap * 2 - today);
  end if;
  insert into public.bulk_runs (user_id, created_by, name, rehab_level, total)
  values (desk, me, coalesce(nullif(left(trim(p_name), 80), ''), 'List of ' || n), lvl, n)
  returning id into run;
  insert into public.bulk_items (run_id, user_id, n, address, zip)
  select run, desk, r.ord::int,
         left(trim(r.v->>'address'), 160),
         case when coalesce(r.v->>'zip', '') ~ '^\d{5}$' then r.v->>'zip' end
  from jsonb_array_elements(p_rows) with ordinality as r(v, ord)
  where length(trim(coalesce(r.v->>'address', ''))) between 3 and 160;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'None of those lines look like a street address.'; end if;
  update public.bulk_runs set total = n where id = run;
  return jsonb_build_object('id', run, 'total', n);
end;
$$;
revoke all on function public.start_bulk(jsonb, text, text) from public, anon;
grant execute on function public.start_bulk(jsonb, text, text) to authenticated;

-- The worker takes up to n rows: oldest run first, one desk's long list doesn't starve the others (at most 10 rows per
-- run per claim), and a row stuck in 'working' over 5 minutes is taken again (up to 3 tries).
drop function if exists public.bulk_claim(integer);
create or replace function public.bulk_claim(p_n integer)
returns setof public.bulk_items language plpgsql volatile security definer set search_path = public as $$
begin
  return query
  with pick as (
    select i.id from (
      select i.id, i.run_id, i.n, row_number() over (partition by i.run_id order by i.n) as k
      from public.bulk_items i
      where (i.status = 'queued' or (i.status = 'working' and i.claimed_at < now() - interval '5 minutes'))
        and i.attempts < 3
    ) i
    join public.bulk_runs r on r.id = i.run_id
    where i.k <= 10
    order by r.created_at, i.n
    limit greatest(1, least(p_n, 60))
  )
  update public.bulk_items b set status = 'working', attempts = b.attempts + 1, claimed_at = now(), updated_at = now()
  from pick where b.id = pick.id
    and (b.status = 'queued' or (b.status = 'working' and b.claimed_at < now() - interval '5 minutes'))
  returning b.*;
  update public.bulk_runs r set status = 'working' where r.status = 'queued'
    and exists (select 1 from public.bulk_items i where i.run_id = r.id and i.status = 'working');
end;
$$;

-- Save one row and keep its run's counts. p_status: done | failed | retry (back in line for another try).
create or replace function public.bulk_save(p_id uuid, p_status text, p_result jsonb default null, p_answer jsonb default null, p_error text default null)
returns void language plpgsql volatile security definer set search_path = public as $$
declare run uuid;
begin
  update public.bulk_items set
    status = case when p_status = 'retry' and attempts < 3 then 'queued' when p_status = 'retry' then 'failed' else p_status end,
    result = p_result, answer = p_answer, error = left(p_error, 300), updated_at = now()
  where id = p_id returning run_id into run;
  if run is null then return; end if;
  update public.bulk_runs r set
    done = (select count(*) from public.bulk_items where run_id = run and status = 'done'),
    failed = (select count(*) from public.bulk_items where run_id = run and status = 'failed')
  where r.id = run;
  update public.bulk_runs set status = 'done', finished_at = now()
  where id = run and status <> 'done' and done + failed >= total;
end;
$$;
revoke all on function public.bulk_claim(integer), public.bulk_save(uuid, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.bulk_claim(integer), public.bulk_save(uuid, text, jsonb, jsonb, text) to service_role;

-- The worker: every minute while there's work (the function returns at once when there isn't).
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('bulk-work') where exists (select 1 from cron.job where jobname = 'bulk-work');
    perform cron.schedule('bulk-work', '* * * * *', $cron$
      select net.http_post(
        url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/lookup',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
        body := '{"action":"bulk_work"}'::jsonb,
        timeout_milliseconds := 150000
      )
      where exists (select 1 from public.bulk_items where status in ('queued', 'working') and attempts < 3);
    $cron$);
  end if;
end $$;

-- Keep 90 days.
create or replace function public.purge_old_bulk_runs()
returns void language sql security definer set search_path = public as $$
  delete from public.bulk_runs where created_at < now() - interval '90 days';
$$;
revoke all on function public.purge_old_bulk_runs() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('bulk-purge') where exists (select 1 from cron.job where jobname = 'bulk-purge');
    perform cron.schedule('bulk-purge', '23 8 * * *', 'select public.purge_old_bulk_runs()');
  end if;
end $$;

-- What the desk the signed-in person works in may do. Teammates on an Acq.Desk Pro desk get Pro's features
-- (CSV export, bulk analyze); before this the app checked the teammate's own plan and billing row, which they don't have.
create or replace function public.my_desk_plan()
returns jsonb language sql stable security definer set search_path = public as $$
  with d as (select public.my_desk() as id)
  select case when (select id from d) is null then null else jsonb_build_object(
    'plan', public.effective_plan((select id from d)),
    'comped', coalesce((select comped from public.profiles where id = (select id from d)), false),
    'csv_export', coalesce((select comped from public.profiles where id = (select id from d)), false)
                  or coalesce((select csv_export from public.plan_entitlements where plan = public.effective_plan((select id from d))), false),
    'bulk_rows', public.desk_bulk_rows((select id from d)),
    'seats', public.desk_seats((select id from d)),
    'role', public.desk_role_of(auth.uid())
  ) end;
$$;
revoke all on function public.my_desk_plan() from public, anon;
grant execute on function public.my_desk_plan() to authenticated;
