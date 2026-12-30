-- The homepage's two counts, made right (Elijah, Dec 29, 2026: "yup", to counting Detroit and dropping the repeats).
-- "Properties" left out Detroit, whose parcels sit in detroit_parcels: now its parcels with a house size are added (not its
-- vacant lots). "Sales analyzed" counted about 9,760 sales twice, because two files added in PR #264 repeat sales already held.
-- No row is deleted and no table changes. The new sales count shows after the next nightly run, the properties count after
-- the next hourly refresh; the site saves both at its next build.

-- 0067's run, with the repeats left out.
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
  with denver as materialized (
    select distinct sale_date, price, zip, substring(address from '^\s*(\d+)') as house
    from public.market_sales where market = 'co-denver' and sale_date between since and current_date
  ),
  cook_sales as materialized (
    select distinct market, sale_date, price, zip
    from public.market_sales where market in ('cook', 'cook-suburbs') and sale_date between since and current_date
  )
  select market, zip, count(*), count(*) filter (where ok),
    case when count(*) filter (where ok) >= 8 then round((percentile_cont(0.5) within group (order by price) filter (where ok))::numeric) end,
    case when count(*) filter (where ok and sqft >= 300) >= 8 then round((percentile_cont(0.5) within group (order by price / sqft) filter (where ok and sqft >= 300))::numeric, 2) end,
    max(floor), max(sale_date)
  from (
    select s.market, case when s.zip ~ '^\d{5}$' then s.zip else '' end as zip, s.sale_date, s.price, s.sqft, s.arms_length as ok, null::numeric as floor
    from public.market_sales s
    where s.sale_date between since and current_date
      -- Colorado's statewide file repeats the sales Denver's own file holds
      and not exists (select 1 from denver v where s.market = 'co-statewide' and v.sale_date = s.sale_date and v.price = s.price
        and v.zip = s.zip and v.house = substring(s.address from '^\s*(\d+)'))
    union all
    select case when d.market = 'cook' then 'cook-1m' else d.market end, case when d.zip ~ '^\d{5}$' then d.zip else '' end, d.sale_date, d.price, null,
      -- Florida and Cook carry no arm's-length code here: a deed for one property counts as a price, a bundled deed doesn't
      case when d.data ? 'armsLength' then d.data->>'armsLength' = 'true' else coalesce(d.data->>'multiParcel', 'false') <> 'true' end,
      case when d.market = 'cook' then 1000000 when d.market like 'florida%' then 2000000 end
    from public.market_deals d
    where d.sale_date between since and current_date
      -- Cook's $1M+ deeds, less the ones Chicago's file holds (same day and price) or the suburbs' file holds (and same ZIP)
      and not exists (select 1 from cook_sales c where d.market = 'cook' and c.market = 'cook' and c.sale_date = d.sale_date and c.price = d.price)
      and not exists (select 1 from cook_sales c where d.market = 'cook' and c.market = 'cook-suburbs' and c.sale_date = d.sale_date and c.price = d.price and c.zip = d.zip)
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

-- 0067's count, with one change: Detroit's houses are in "properties".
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
    'properties', (select count(*) from public.market_parcels) + (select count(*) from public.detroit_parcels where sqft > 0),
    'sales24', (select sales from public.sales_analysis_runs order by id desc limit 1),
    'deeds', (select count(*) from public.market_deals),
    'activeBuyers', (select count(*) from public.market_buyers where active),
    'asOf', to_char(now() at time zone 'America/Chicago', 'YYYY-MM-DD')
  );
$$;
revoke all on function public.site_stats_compute() from public, anon, authenticated;
