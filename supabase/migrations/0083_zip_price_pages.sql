-- Home prices by ZIP for the public site, beyond Detroit (Elijah, Dec 30, 2026: "point google to more pages").
-- ZIP and city totals only: no address, parcel, owner, buyer or seller leaves these functions. Additive: one new table, two
-- functions the server runs, one the site build reads, one nightly job. No value, max offer or screen reads any of it.
-- The site build calls zip_price_pages() with the public key (tools/market-pages/city-prices.mjs) and writes static files, so
-- visitors never reach the database. Take a place off the site by removing its line from zip_price_places().

create table if not exists public.zip_price_cache (
  market      text primary key,
  stats       jsonb not null,
  computed_at timestamptz not null default now()
);
alter table public.zip_price_cache enable row level security; -- no policies: server only
revoke all on public.zip_price_cache from anon, authenticated;
grant all on public.zip_price_cache to service_role;

-- The places with pages. named_buyers: the file says whether a company bought, so company purchases can be counted.
create or replace function public.zip_price_places()
returns table (market text, named_buyers boolean)
language sql immutable
set search_path = public
as $$
  values ('cook', true), ('philadelphia', true), ('cuyahoga', false), ('pa-allegheny', false),
         ('oh-franklin', false), ('co-denver', false), ('wi-milwaukee', false), ('dc-washington', false);
$$;
revoke all on function public.zip_price_places() from public, anon, authenticated;

-- One place: market-price sales of homes in the 12 months up to its newest recorded sale (files lag, some by months).
-- Every figure needs 8 sales behind it, or it is null. A ZIP needs 40 sales to be listed.
create or replace function public.zip_price_compute(p_market text)
returns jsonb
language sql stable
security definer
set search_path = public
set statement_timeout = '2min'
as $$
  with raw as materialized (
    select zip, sale_date, price, case when sqft between 300 and 20000 then sqft end as sqft, coalesce(buyer_business, false) as company,
      case when facts->>'yearBuilt' ~ '^\d{4}$' and (facts->>'yearBuilt')::int between 1700 and extract(year from current_date)::int then (facts->>'yearBuilt')::int end as built
    from market_sales
    where market = p_market and arms_length and zip ~ '^\d{5}$' and price >= 10000
      and sale_date between current_date - 1100 and current_date
      and coalesce(facts->>'style', '') !~* 'vacant'
  ),
  span as (select max(sale_date) as last_day, max(sale_date) - 364 as first_day from raw),
  s as (select raw.* from raw, span where sale_date >= first_day),
  listed as (select zip from s group by zip having count(*) >= 40),
  g as (
    select s.zip, grouping(s.zip) = 1 as whole, count(*) as n,
      percentile_cont(0.5) within group (order by price) as med,
      percentile_cont(0.25) within group (order by price) as low,
      percentile_cont(0.75) within group (order by price) as high,
      count(sqft) as sized,
      percentile_cont(0.5) within group (order by price / sqft) filter (where sqft is not null) as ppsf,
      percentile_cont(0.5) within group (order by sqft) filter (where sqft is not null) as size,
      count(built) as dated, percentile_disc(0.5) within group (order by built) as built,
      count(*) filter (where sqft < 1000) as n1, percentile_cont(0.5) within group (order by price) filter (where sqft < 1000) as p1,
      count(*) filter (where sqft >= 1000 and sqft < 1500) as n2, percentile_cont(0.5) within group (order by price) filter (where sqft >= 1000 and sqft < 1500) as p2,
      count(*) filter (where sqft >= 1500 and sqft < 2000) as n3, percentile_cont(0.5) within group (order by price) filter (where sqft >= 1500 and sqft < 2000) as p3,
      count(*) filter (where sqft >= 2000) as n4, percentile_cont(0.5) within group (order by price) filter (where sqft >= 2000) as p4,
      count(*) filter (where price < 100000) as b1, count(*) filter (where price >= 100000 and price < 200000) as b2,
      count(*) filter (where price >= 200000 and price < 350000) as b3, count(*) filter (where price >= 350000 and price < 500000) as b4,
      count(*) filter (where price >= 500000) as b5,
      count(*) filter (where company) as co, percentile_cont(0.5) within group (order by price) filter (where company) as co_med
    from s group by grouping sets ((s.zip), ())
  ),
  j as (
    select g.zip, g.whole, jsonb_build_object(
      'sales', n, 'median', round(med::numeric, -3), 'low', round(low::numeric, -3), 'high', round(high::numeric, -3),
      'ppsf', case when sized >= 8 then round(ppsf::numeric) end, 'sqft', case when sized >= 8 then round(size::numeric, -1) end,
      'built', case when dated >= 8 then built end,
      'sizes', jsonb_build_array(
        jsonb_build_object('n', n1, 'median', case when n1 >= 8 then round(p1::numeric, -3) end),
        jsonb_build_object('n', n2, 'median', case when n2 >= 8 then round(p2::numeric, -3) end),
        jsonb_build_object('n', n3, 'median', case when n3 >= 8 then round(p3::numeric, -3) end),
        jsonb_build_object('n', n4, 'median', case when n4 >= 8 then round(p4::numeric, -3) end)),
      'bands', jsonb_build_array(b1, b2, b3, b4, b5),
      'companies', case when (select named_buyers from zip_price_places() p where p.market = p_market) then co end,
      'companyMedian', case when (select named_buyers from zip_price_places() p where p.market = p_market) and co >= 8 then round(co_med::numeric, -3) end
    ) as o
    from g
  )
  select case when exists (select 1 from listed) then jsonb_build_object(
    'market', p_market, 'from', (select first_day from span), 'to', (select last_day from span),
    'all', (select o from j where whole),
    'zips', (select jsonb_agg(jsonb_build_object('zip', j.zip) || j.o order by j.zip) from j join listed l on l.zip = j.zip where not j.whole)
  ) end;
$$;
revoke all on function public.zip_price_compute(text) from public, anon, authenticated;

-- One place at a time; a place with nothing to show keeps its last good row.
create or replace function public.refresh_zip_prices()
returns integer
language plpgsql
security definer
set search_path = public
set statement_timeout = '10min'
as $$
declare p record; j jsonb; done integer := 0;
begin
  for p in select market from zip_price_places() loop
    j := zip_price_compute(p.market);
    if j is null then continue; end if;
    insert into zip_price_cache (market, stats, computed_at) values (p.market, j, now())
    on conflict (market) do update set stats = excluded.stats, computed_at = excluded.computed_at;
    done := done + 1;
  end loop;
  delete from zip_price_cache c where not exists (select 1 from zip_price_places() x where x.market = c.market);
  return done;
end $$;
revoke all on function public.refresh_zip_prices() from public, anon, authenticated;
grant execute on function public.refresh_zip_prices() to service_role;

-- What the site build reads: the saved rows, instant.
create or replace function public.zip_price_pages()
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(stats || jsonb_build_object('asOf', (computed_at at time zone 'America/Chicago')::date) order by market), '[]'::jsonb) from zip_price_cache;
$$;
revoke all on function public.zip_price_pages() from public;
grant execute on function public.zip_price_pages() to anon, authenticated, service_role;

select public.refresh_zip_prices();

-- 3:19 AM Central in winter: after the sales analysis (3:07), before the site's nightly build (3:37).
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('zip-prices') where exists (select 1 from cron.job where jobname = 'zip-prices');
    perform cron.schedule('zip-prices', '19 9 * * *', 'select public.refresh_zip_prices();');
  end if;
end $$;
