-- Scale Plan fix A, step 2 (2026-11-29): a shared valuing worker.
-- Every 10 minutes (between agent ticks) the `agents` function's cron-only `values` action takes the best
-- houses that some account is waiting on and nobody has valued in the last 7 days, values each ONCE, and saves it
-- to `parcel_values`. Account runs then apply their own buy box with pure math (0019). County load grows with
-- the number of houses in our markets, not the number of users.

-- Houses the county didn't answer for: skipped for 2 hours so one bad address can't eat every run.
create table if not exists public.parcel_value_tries (
  parcel_id text primary key,
  tried_at timestamptz not null default now(),
  tries integer not null default 1,
  error text
);
alter table public.parcel_value_tries enable row level security;
revoke all on public.parcel_value_tries from anon, authenticated;

-- Speeds up the worker's pick across all accounts.
create index if not exists leads_unpriced_parcel on public.leads (parcel_id, score desc) where priced_at is null and status in ('new','saved');

-- The next houses to value: waited on by an account that has agent access, no fresh shared value, not tried recently.
-- Best lead score first; ties go to houses more accounts are waiting on.
create or replace function public.parcels_to_value(n integer)
returns table (parcel_id text, address text, zip text, waiting integer)
language sql stable security definer set search_path = public as $$
  with ok as (select p.id from public.profiles p where public.has_agent_access(p.id))
  select l.parcel_id, min(l.address), min(l.zip), count(*)::integer
  from public.leads l
  join ok on ok.id = l.user_id
  where l.priced_at is null and l.status in ('new','saved') and l.parcel_id <> ''
    and not exists (select 1 from public.parcel_values v where v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days')
    and not exists (select 1 from public.parcel_value_tries t where t.parcel_id = l.parcel_id and t.tried_at > now() - interval '2 hours')
  group by l.parcel_id
  order by max(l.score) desc, count(*) desc
  limit greatest(0, least(n, 500));
$$;
revoke all on function public.parcels_to_value(integer) from public, anon, authenticated;
grant execute on function public.parcels_to_value(integer) to service_role;

-- Old tries are noise after a day.
create or replace function public.purge_value_tries() returns void language sql security definer set search_path = public as $$
  delete from public.parcel_value_tries where tried_at < now() - interval '1 day';
$$;
revoke all on function public.purge_value_tries() from public, anon, authenticated;

-- The worker: minutes 5, 15, 25... (agent ticks run at 0, 10, 20...). Same auth as agents-tick.
select cron.unschedule('value-parcels') where exists (select 1 from cron.job where jobname = 'value-parcels');
select cron.schedule('value-parcels', '5-59/10 * * * *', $cron$
  select public.purge_value_tries();
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/agents',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"values"}'::jsonb,
    timeout_milliseconds := 150000
  ) where exists (select 1 from public.parcels_to_value(1));
$cron$);
