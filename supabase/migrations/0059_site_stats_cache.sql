-- Homepage numbers, cached. 0058's site_stats() counted every row on each call (about 4.6 s), past the anon role's
-- statement timeout, so the deploy job's call failed and the homepage hid its numbers. Now a cron job counts once an
-- hour into one row, and site_stats() just reads that row. Totals only, as before.

create table if not exists public.site_stats_cache (
  id int primary key default 1 check (id = 1),
  stats jsonb not null,
  computed_at timestamptz not null default now()
);
alter table public.site_stats_cache enable row level security; -- no policies: only the functions below read it

-- The count (0058's body), for the server only.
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
    'sales24', (select count(*) from public.market_sales where sale_date >= (current_date - interval '24 months')),
    'deeds', (select count(*) from public.market_deals),
    'activeBuyers', (select count(*) from public.market_buyers where active),
    'asOf', to_char(now() at time zone 'America/Chicago', 'YYYY-MM-DD')
  );
$$;
revoke all on function public.site_stats_compute() from public, anon, authenticated;

create or replace function public.refresh_site_stats()
returns jsonb
language sql
security definer
set search_path = public
as $$
  insert into public.site_stats_cache (id, stats, computed_at)
  values (1, public.site_stats_compute(), now())
  on conflict (id) do update set stats = excluded.stats, computed_at = excluded.computed_at
  returning stats;
$$;
revoke all on function public.refresh_site_stats() from public, anon, authenticated;

-- What the site reads: the cached row (instant). Same shape as before.
create or replace function public.site_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select stats from public.site_stats_cache where id = 1;
$$;
revoke all on function public.site_stats() from public;
grant execute on function public.site_stats() to anon, authenticated;

select public.refresh_site_stats();

do $$ begin
  perform cron.unschedule('site-stats-refresh') where exists (select 1 from cron.job where jobname = 'site-stats-refresh');
  perform cron.schedule('site-stats-refresh', '17 * * * *', 'select public.refresh_site_stats();');
end $$;
