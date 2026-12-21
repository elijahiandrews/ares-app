-- Homepage numbers, from what's actually loaded (Elijah, Dec 20: "they should be auto updated").
-- Totals only: no address, owner, buyer name or row ever leaves. The site doesn't call this per visit: the deploy job
-- (every push and nightly) saves the answer as /stats.json, so visitors never reach the database.

create or replace function public.site_stats()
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
    'sales24', (select count(*) from public.market_sales where sale_date >= (current_date - interval '24 months')),
    'deeds', (select count(*) from public.market_deals),
    'activeBuyers', (select count(*) from public.market_buyers where active),
    'asOf', to_char(now() at time zone 'America/Chicago', 'YYYY-MM-DD')
  );
$$;

revoke all on function public.site_stats() from public;
grant execute on function public.site_stats() to anon, authenticated;
