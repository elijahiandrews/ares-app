-- 0057: keep Atlas's county sources loading on their own, and one view of everything collected.
-- (Build, Dec 20, 2026: Elijah, "tonight we are going to work on continuing to aggregate and organize the data we've collected".)
--  * cron `markets-atlas` (hourly at :11) calls `markets` {"action":"atlas_refresh"}: Michigan, Illinois and Ohio
--    parcels/owners into market_parcels, MyDec and Stark deed sales into market_deals (engine ATLAS_LOADS).
--  * cron `markets-georgia` (every 6 hours at :33) calls {"action":"ga_refresh"} (DeKalb parcels, Augusta sales);
--    it rests 30 days after a full pass, so most calls return at once.
--  * data_inventory(): rows, freshness and what each market's data can do, per table and market. Service role only.
-- Nothing here is shown to customers; markets_live is unchanged.

select cron.schedule('markets-atlas', '11 * * * *', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/markets',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"atlas_refresh"}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);

select cron.schedule('markets-georgia', '33 */6 * * *', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/markets',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"ga_refresh"}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);

create or replace function public.data_inventory()
returns table (
  data_table text, market text, state text, rows bigint, zips bigint,
  oldest date, newest date, last_loaded timestamptz,
  arms_length bigint, with_size bigint, with_owner bigint, with_buyer bigint
)
language sql stable security definer set search_path = public as $$
  select 'market_sales', s.market,
         case s.market when 'cook' then 'IL' when 'cuyahoga' then 'OH' when 'philadelphia' then 'PA' end,
         count(*), count(distinct s.zip) filter (where s.zip ~ '^\d{5}$'),
         min(s.sale_date) filter (where s.sale_date >= '1990-01-01'), max(s.sale_date), max(s.loaded_at),
         count(*) filter (where s.arms_length), count(*) filter (where s.sqft > 0), null::bigint,
         count(*) filter (where s.buyer_business)
    from market_sales s group by s.market
  union all
  select 'market_parcels', case when p.market like 'florida:%' then 'florida' else p.market end,
         case when p.market like 'florida:%' then 'FL' when p.market = 'cook' then 'IL' else upper(split_part(p.market, '-', 1)) end,
         count(*), count(distinct p.zip) filter (where p.zip ~ '^\d{5}$'),
         null::date, null::date, max(p.updated_at),
         null::bigint, count(*) filter (where (p.data->>'livingSqft')::numeric > 0 or (p.data->>'sqft')::numeric > 0),
         count(*) filter (where coalesce(p.owner, '') <> ''), null::bigint
    from market_parcels p group by 2, 3
  union all
  select 'market_deals', case when d.market like 'florida:%' then 'florida' else d.market end,
         case when d.market like 'florida:%' then 'FL' when d.market = 'cook' then 'IL' else upper(split_part(d.market, '-', 1)) end,
         count(*), count(distinct d.zip) filter (where d.zip ~ '^\d{5}$'),
         min(d.sale_date), max(d.sale_date), max(d.updated_at),
         count(*) filter (where coalesce((d.data->>'armsLength')::boolean, true)), null::bigint, null::bigint,
         count(*) filter (where coalesce(d.buyer, '') <> '')
    from market_deals d group by 2, 3
  union all
  select 'market_buyers', b.market, case b.market when 'cook' then 'IL' when 'detroit' then 'MI' end,
         count(*), null::bigint, null::date, max(b.last_buy_at)::date, max(b.scanned_at),
         count(*) filter (where b.active), null::bigint, null::bigint, null::bigint
    from market_buyers b group by b.market
  union all
  select 'parcel_values', 'detroit', 'MI', count(*), count(distinct v.zip), null, null, max(v.priced_at), null, null, null, null
    from parcel_values v
  order by 1, 3, 2;
$$;

revoke all on function public.data_inventory() from public, anon, authenticated;
grant execute on function public.data_inventory() to service_role;
