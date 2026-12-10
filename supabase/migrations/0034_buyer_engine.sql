-- Buyer Engine, Phase 1 (project doc "Buyer Engine Spec", approved Dec 9, 2026).
-- Active cash buyers found in county deed records, with the buy box inferred from what they bought.
-- Public records, shared by every account (like parcel_values): only the server writes; signed-in users read.
-- Nothing here contacts anyone.

create table if not exists public.market_buyers (
  market text not null default 'detroit',
  key text not null,                 -- normalized name (engine normalizeBuyer)
  name text not null,                -- as recorded on the deed
  kind text not null check (kind in ('llc', 'corp', 'trust', 'person')),
  active boolean not null default false,
  buys_total integer not null default 0,
  buys_12m integer not null default 0,
  last_buy_at date,
  zips text[] not null default '{}', -- inferred buy box ZIPs (80% of their buys)
  price_low integer,
  price_high integer,
  median_price integer,
  tier text check (tier in ('entry', 'mid', 'upper', 'luxury')),
  strategy text check (strategy in ('flip', 'hold', 'unknown')),
  condition text check (condition in ('as-is', 'renovated', 'mixed')),
  per_quarter numeric,
  card text,                         -- plain-English buy box
  purchases jsonb not null default '[]'::jsonb, -- newest 25 purchases, each dated, with resale when found
  source text not null default 'county deed records',
  scanned_at timestamptz not null default now(),
  primary key (market, key)
);
create index if not exists market_buyers_active_zips on public.market_buyers using gin (zips) where active;
create index if not exists market_buyers_active_last on public.market_buyers (market, last_buy_at desc) where active;

alter table public.market_buyers enable row level security;
revoke all on public.market_buyers from anon;
grant select on public.market_buyers to authenticated;
drop policy if exists "signed-in users read market buyers" on public.market_buyers;
create policy "signed-in users read market buyers" on public.market_buyers for select to authenticated using (true);

-- Daily scan at 09:41 UTC (about 3:41 AM Central), after the county's overnight refresh.
select cron.schedule('buyer-scan', '41 9 * * *', $cron$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/buyers',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"scan"}'::jsonb,
    timeout_milliseconds := 150000
  );
$cron$);
