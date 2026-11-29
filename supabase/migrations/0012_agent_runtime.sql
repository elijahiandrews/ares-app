-- Agent runtime: the eight agents work every account in the background (the `agents` Edge Function,
-- run by pg_cron). They find, price, match, draft and remind. They never send, sign or spend.

-- Agents act on leads as well as deals, so an event can belong to a lead, a deal, or the whole account.
alter table public.deal_events alter column deal_id drop not null;
alter table public.deal_events add column if not exists lead_id uuid references public.leads on delete cascade;
alter table public.deal_events drop constraint if exists deal_events_kind_check;
alter table public.deal_events add constraint deal_events_kind_check
  check (kind in ('call','text','email','note','stage','doc','offer','followup','scan','price','match','draft','alert','brief'));
-- One open task per thing to do: lets agents add a reminder without ever duplicating it.
alter table public.deal_events add column if not exists task_key text;
create unique index if not exists deal_events_open_task on public.deal_events (user_id, task_key) where task_key is not null and done_at is null;
create index if not exists deal_events_user_recent on public.deal_events (user_id, created_at desc);

-- Pricer's numbers on each lead, and what Matchmaker found.
alter table public.leads
  add column if not exists arv_low integer,
  add column if not exists arv_high integer,
  add column if not exists rehab integer,
  add column if not exists max_offer integer,
  add column if not exists sqft integer,
  add column if not exists comps integer,
  add column if not exists buyers_nearby integer,
  add column if not exists top_buyer text,
  add column if not exists fits_box boolean,
  add column if not exists priced_at timestamptz,
  add column if not exists price_note text;
create index if not exists leads_unpriced on public.leads (user_id, score desc) where priced_at is null and status in ('new','saved');

-- When Pricer last re-checked a deal against new county sales.
alter table public.deals add column if not exists priced_at timestamptz;

-- When each account's agents last ran.
alter table public.profiles
  add column if not exists agents_ran_at timestamptz,
  add column if not exists scout_ran_at timestamptz,
  add column if not exists brief_on date;

-- Every run, for troubleshooting (service role only).
create table if not exists public.agent_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary jsonb,
  error text
);
create index if not exists agent_runs_user on public.agent_runs (user_id, started_at desc);
alter table public.agent_runs enable row level security;

-- Run the agents every 10 minutes. Each tick works the accounts that have waited longest.
select cron.unschedule('agents-tick') where exists (select 1 from cron.job where jobname = 'agents-tick');
select cron.schedule('agents-tick', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/agents',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc'),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);
