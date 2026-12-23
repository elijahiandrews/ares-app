-- The sales analysis run (Elijah, Dec 23, 2026: "create another agent run that helps us analyze more sales").
-- Until now only the sales in market_sales (Chicago, Cleveland, Philadelphia) were read by anything, so the homepage's
-- "Sales analyzed" left out every sale held in market_deals. This run reads both, once a night, and works out what homes
-- sell for in each ZIP. "Sales analyzed" is then the number of sales the last run read. Totals and ZIP medians only:
-- no address, owner or buyer. Additive; no customer screen reads market_zip_prices yet.

create table if not exists public.market_zip_prices (
  market         text not null,
  zip            text not null,                -- '' when the source gives no ZIP: one row for the whole market
  sales          int  not null,                -- sales read in the last 24 months
  market_sales   int  not null,                -- of those, sales at a market price (the source's own rules)
  median_price   numeric,                      -- market-price sales only; null under 8 of them
  median_ppsf    numeric,                      -- the same, for sales with a house size; null under 8 of them
  price_floor    numeric,                      -- the source holds only sales at or above this, so its medians are high-end prices
  newest_sale    date,
  computed_at    timestamptz not null default now(),
  primary key (market, zip)
);
alter table public.market_zip_prices enable row level security; -- no policies: server only
revoke all on public.market_zip_prices from anon, authenticated;
grant all on public.market_zip_prices to service_role;

create table if not exists public.sales_analysis_runs (
  id          bigint generated always as identity primary key,
  sales       int not null,                    -- sales read
  priced      int not null,                    -- of those, at a market price
  zips        int not null,
  by_market   jsonb not null,
  finished_at timestamptz not null default now()
);
alter table public.sales_analysis_runs enable row level security;
revoke all on public.sales_analysis_runs from anon, authenticated;
grant all on public.sales_analysis_runs to service_role;

-- Reads every recorded sale held from the last 24 months (Elijah, Dec 23: "dont leave out that data"). Florida's $2M+ and
-- Cook's $1M+ sales stay in rows of their own with their price floor, so they never move a ZIP's ordinary median; Cook's
-- are market 'cook-1m', less the ones market_sales already holds (same day and price), so none counts twice. Sales with no
-- ZIP (Augusta) are one row per market. Detroit is counted on the site from its own nightly file.
create or replace function public.run_sales_analysis()
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '10min'
as $$
declare
  since date := (current_date - interval '24 months')::date;
  r public.sales_analysis_runs;
begin
  -- one run at a time
  if not pg_try_advisory_xact_lock(hashtext('run_sales_analysis')) then return null; end if;

  delete from public.market_zip_prices where true;
  insert into public.market_zip_prices (market, zip, sales, market_sales, median_price, median_ppsf, price_floor, newest_sale)
  select market, zip, count(*), count(*) filter (where ok),
    case when count(*) filter (where ok) >= 8 then round((percentile_cont(0.5) within group (order by price) filter (where ok))::numeric) end,
    case when count(*) filter (where ok and sqft >= 300) >= 8 then round((percentile_cont(0.5) within group (order by price / sqft) filter (where ok and sqft >= 300))::numeric, 2) end,
    max(floor), max(sale_date)
  from (
    select s.market, case when s.zip ~ '^\d{5}$' then s.zip else '' end as zip, s.sale_date, s.price, s.sqft, s.arms_length as ok, null::numeric as floor
    from public.market_sales s
    where s.sale_date between since and current_date
    union all
    select case when d.market = 'cook' then 'cook-1m' else d.market end, case when d.zip ~ '^\d{5}$' then d.zip else '' end, d.sale_date, d.price, null,
      -- Florida and Cook carry no arm's-length code here: a deed for one property counts as a price, a bundled deed doesn't
      case when d.data ? 'armsLength' then d.data->>'armsLength' = 'true' else coalesce(d.data->>'multiParcel', 'false') <> 'true' end,
      case when d.market = 'cook' then 1000000 when d.market like 'florida%' then 2000000 end
    from public.market_deals d
    where d.sale_date between since and current_date
      and not (d.market = 'cook' and exists (select 1 from public.market_sales c where c.market = 'cook' and c.sale_date = d.sale_date and c.price = d.price))
  ) x
  group by market, zip;

  insert into public.sales_analysis_runs (sales, priced, zips, by_market)
  select coalesce(sum(n), 0), coalesce(sum(p), 0), coalesce(sum(z), 0), coalesce(jsonb_object_agg(market, n), '{}'::jsonb)
  from (select market, sum(sales) n, sum(market_sales) p, count(*) filter (where zip <> '') z from public.market_zip_prices group by market) m
  returning * into r;
  return to_jsonb(r);
end $$;
revoke all on function public.run_sales_analysis() from public, anon, authenticated;
grant execute on function public.run_sales_analysis() to service_role;

-- 0059's count, with one change: sales24 is what the last analysis run read.
create or replace function public.site_stats_compute()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with markets as (
    select 'detroit'::text as m
    union select market from public.market_parcels
    union select market from public.market_sales
    union select market from public.market_deals
  ),
  placed as (
    select m,
      case
        when m = 'detroit' then 'MI'
        when m like 'florida%' then 'FL'
        when m = 'cook' then 'IL'
        when m = 'cuyahoga' then 'OH'
        when m = 'philadelphia' then 'PA'
        when m ~ '^[a-z]{2}-' then upper(left(m, 2))
      end as st
    from markets
  )
  select jsonb_build_object(
    'states', (select count(distinct st) from placed where st is not null),
    'counties', (select count(*) from placed where st is not null),
    'properties', (select count(*) from public.market_parcels),
    'sales24', (select sales from public.sales_analysis_runs order by id desc limit 1),
    'deeds', (select count(*) from public.market_deals),
    'activeBuyers', (select count(*) from public.market_buyers where active),
    'asOf', to_char(now() at time zone 'America/Chicago', 'YYYY-MM-DD')
  );
$$;
revoke all on function public.site_stats_compute() from public, anon, authenticated;

select public.run_sales_analysis();

-- 3:07 AM Central in winter: before the site's nightly build (3:37) saves the numbers.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('sales-analysis') where exists (select 1 from cron.job where jobname = 'sales-analysis');
    perform cron.schedule('sales-analysis', '7 9 * * *', 'select public.run_sales_analysis();');
  end if;
end $$;
