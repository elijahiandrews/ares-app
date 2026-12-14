-- Live markets beyond Detroit (project doc "RELLM Spec" §9). House sales for each graded market, loaded daily by the
-- `markets` function from the county's free public records, read by `lookup` and `brain` for comps.
-- Parties are reduced to business / person (no names). Service role only: no user reads this table directly.
-- Which markets customers can use is `app_config.markets_live` (comma list; Detroit always works). Default: none
-- beyond Detroit, since each market goes live on Elijah's OK after its 50-house spot check.

create table if not exists public.market_sales (
  market          text not null,
  sale_key        text not null,                 -- parcel|date|price
  parcel_id       text,
  address         text not null,
  street          text not null,                 -- normalized: house number + street name, no suffix
  zip             text not null default '',
  sale_date       date not null,
  price           numeric not null,
  sqft            numeric,
  lat             double precision,
  lng             double precision,
  arms_length     boolean not null,
  buyer_business  boolean not null default false,
  seller_business boolean not null default false,
  facts           jsonb,
  loaded_at       timestamptz not null default now(),
  primary key (market, sale_key)
);
create index if not exists market_sales_zip on public.market_sales (market, zip, sale_date desc);
create index if not exists market_sales_street on public.market_sales (market, street);
create index if not exists market_sales_place on public.market_sales (market, lat, lng);

-- One row per market and calendar quarter loaded (so a load resumes where it stopped).
create table if not exists public.market_sales_loads (
  market        text not null,
  quarter_start date not null,
  rows          int not null default 0,
  complete      boolean not null default false,
  loaded_at     timestamptz not null default now(),
  primary key (market, quarter_start)
);

alter table public.market_sales enable row level security;
alter table public.market_sales_loads enable row level security;
revoke all on public.market_sales, public.market_sales_loads from anon, authenticated;
grant all on public.market_sales, public.market_sales_loads to service_role;

insert into public.app_config (key, value) values ('markets_live', '') on conflict (key) do nothing;

-- Load: every hour at :41, the `markets` function loads the oldest missing (or the current) quarter for each market.
select cron.unschedule('market-sales-load') where exists (select 1 from cron.job where jobname = 'market-sales-load');
select cron.schedule('market-sales-load', '41 * * * *', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/markets',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"load_sales"}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);
