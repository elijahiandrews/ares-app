-- 0080: our own copy of Detroit's parcel file and its last 25 months of sales, so an address search never waits on the
-- city (Elijah, 2026-12-29: "how can i fix this so county records are always online").
--
-- Why: the city's parcel layer has no index on `address`. On Dec 29 every search by address or house number hung for 40+
-- seconds while counts, pages by record number and sales answered. `lookup` gave up after 15 s and showed "County records
-- are offline". The copy is read page by page with the queries the city does answer, by `lookup` action `detroit_copy`.
--
-- A pass that comes up short of the city's own count is never published and deletes nothing: the last good copy stays.
-- Public records. Server only, additive, safe to re-run. The full parcel file is read weekly, sales nightly.

create table if not exists public.detroit_parcels (
  parcel_id text primary key,
  address text not null default '',
  zip text,
  sqft integer,
  year_built integer,
  lot_sqft integer,
  style text,
  lat double precision,
  lng double precision,
  seen_at timestamptz not null default now()
);
-- serves `address = 'X'` and `address like '303 %'`
create index if not exists detroit_parcels_address on public.detroit_parcels (address text_pattern_ops);

create table if not exists public.detroit_sales (
  sale_id bigint primary key,
  parcel_id text,
  address text,
  sale_date date not null,
  price numeric,
  seller text,
  buyer text,
  terms text,
  class text,
  zip text,
  lat double precision,
  lng double precision,
  seen_at timestamptz not null default now()
);
create index if not exists detroit_sales_zip on public.detroit_sales (zip, sale_date);
create index if not exists detroit_sales_place on public.detroit_sales (lat, lng);

create table if not exists public.detroit_copy (
  kind text primary key check (kind in ('parcels', 'sales')),
  cursor text,                 -- where the pass under way is; null = no pass under way
  started_at timestamptz,      -- when that pass (or the last one) began
  finished_at timestamptz,     -- the last complete pass; null = never, so nothing reads the copy yet
  leased_until timestamptz,    -- one worker at a time, and the wait after a failure
  error text
);
insert into public.detroit_copy (kind) values ('parcels'), ('sales') on conflict do nothing;

alter table public.detroit_parcels enable row level security;
alter table public.detroit_sales enable row level security;
alter table public.detroit_copy enable row level security;
revoke all on public.detroit_parcels, public.detroit_sales, public.detroit_copy from public, anon, authenticated;
grant all on public.detroit_parcels, public.detroit_sales, public.detroit_copy to service_role;

create or replace function public.detroit_copy_due(c public.detroit_copy) returns boolean
language sql stable set search_path = public as $$
  select coalesce(c.leased_until, '-infinity') < now()
     and (c.cursor is not null or c.finished_at is null
          or c.finished_at < now() - case c.kind when 'sales' then interval '20 hours' else interval '6 days 20 hours' end)
$$;

-- Take the next piece of work (sales first: they are the smaller file and change daily).
create or replace function public.detroit_copy_claim() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c detroit_copy;
begin
  select * into c from detroit_copy d where detroit_copy_due(d) order by (kind = 'sales') desc limit 1 for update skip locked;
  if not found then return null; end if;
  update detroit_copy set
    started_at = case when c.cursor is null then now() else started_at end,
    cursor = coalesce(c.cursor, ''),
    leased_until = now() + interval '150 seconds'
  where kind = c.kind returning * into c;
  return jsonb_build_object('kind', c.kind, 'cursor', c.cursor, 'started_at', c.started_at);
end $$;

-- Save one page and move the cursor together, so a stopped run carries on without a gap.
create or replace function public.detroit_copy_page(p_kind text, p_rows jsonb, p_cursor text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if p_kind = 'parcels' then
    insert into detroit_parcels (parcel_id, address, zip, sqft, year_built, lot_sqft, style, lat, lng, seen_at)
    select distinct on (r.parcel_id) r.parcel_id, coalesce(r.address, ''), r.zip, r.sqft, r.year_built, r.lot_sqft, r.style, r.lat, r.lng, now()
    from jsonb_to_recordset(p_rows) r(parcel_id text, address text, zip text, sqft integer, year_built integer, lot_sqft integer, style text, lat double precision, lng double precision)
    where coalesce(r.parcel_id, '') <> ''
    on conflict (parcel_id) do update set address = excluded.address, zip = excluded.zip, sqft = excluded.sqft, year_built = excluded.year_built,
      lot_sqft = excluded.lot_sqft, style = excluded.style, lat = excluded.lat, lng = excluded.lng, seen_at = excluded.seen_at;
  elsif p_kind = 'sales' then
    insert into detroit_sales (sale_id, parcel_id, address, sale_date, price, seller, buyer, terms, class, zip, lat, lng, seen_at)
    select distinct on (r.sale_id) r.sale_id, r.parcel_id, r.address, r.sale_date, r.price, r.seller, r.buyer, r.terms, r.class, r.zip, r.lat, r.lng, now()
    from jsonb_to_recordset(p_rows) r(sale_id bigint, parcel_id text, address text, sale_date date, price numeric, seller text, buyer text, terms text, class text, zip text, lat double precision, lng double precision)
    where r.sale_id is not null and r.sale_date is not null
    on conflict (sale_id) do update set parcel_id = excluded.parcel_id, address = excluded.address, sale_date = excluded.sale_date, price = excluded.price,
      seller = excluded.seller, buyer = excluded.buyer, terms = excluded.terms, class = excluded.class, zip = excluded.zip, lat = excluded.lat, lng = excluded.lng, seen_at = excluded.seen_at;
  else
    raise exception 'unknown copy %', p_kind;
  end if;
  get diagnostics n = row_count;
  update detroit_copy set cursor = p_cursor, error = null, leased_until = now() + interval '150 seconds' where kind = p_kind;
  return n;
end $$;

-- Let go of the work: at once at the end of a run, or after a wait when the city didn't answer.
create or replace function public.detroit_copy_wait(p_kind text, p_seconds integer, p_error text) returns void
language sql security definer set search_path = public as $$
  update detroit_copy set leased_until = now() + make_interval(secs => p_seconds), error = p_error where kind = p_kind
$$;

-- End of a pass. `p_total` is the city's own count. Under 98% of it, the pass starts again and the old copy stays.
create or replace function public.detroit_copy_finish(p_kind text, p_total integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_start timestamptz; seen integer;
begin
  select started_at into v_start from detroit_copy where kind = p_kind for update;
  if p_kind = 'parcels' then select count(*) into seen from detroit_parcels where seen_at >= v_start;
  else select count(*) into seen from detroit_sales where seen_at >= v_start; end if;
  if coalesce(p_total, 0) <= 0 or seen < p_total * 0.98 then
    update detroit_copy set cursor = null, error = format('short pass: %s of %s', seen, p_total), leased_until = now() + interval '30 minutes' where kind = p_kind;
    return jsonb_build_object('ok', false, 'seen', seen, 'total', p_total);
  end if;
  if p_kind = 'parcels' then delete from detroit_parcels where seen_at < v_start;
  else delete from detroit_sales where seen_at < v_start; end if;
  update detroit_copy set cursor = null, error = null, finished_at = now(), leased_until = null where kind = p_kind;
  return jsonb_build_object('ok', true, 'seen', seen, 'total', p_total);
end $$;

-- A ZIP's sales since a date, then sales within a mile of a point across ZIP lines, each with its house's size and facts.
-- Named and ordered as the city's own answer, so the engine's `toSales` treats both the same.
create or replace function public.detroit_sales_for(p_zip text, p_since date, p_lat double precision default null, p_lng double precision default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (
    select d.*, 0 as grp from detroit_sales d where d.zip = p_zip and d.sale_date >= p_since
    union all
    select d.*, 1 from detroit_sales d
    where p_lat is not null and p_lng is not null and d.sale_date >= p_since and d.zip is distinct from p_zip
      and d.lat between p_lat - 0.0146 and p_lat + 0.0146 and d.lng between p_lng - 0.0198 and p_lng + 0.0198
      and 7917.5 * asin(least(1, sqrt(power(sin(radians(d.lat - p_lat) / 2), 2) + cos(radians(p_lat)) * cos(radians(d.lat)) * power(sin(radians(d.lng - p_lng) / 2), 2)))) <= 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'parcel_id', s.parcel_id, 'address', s.address, 'sale_date', s.sale_date, 'amt_sale_price', s.price, 'grantor', s.seller, 'grantee', s.buyer,
    'term_of_sale', s.terms, 'property_class_description', s.class, 'zip_code', s.zip, 'latitude', s.lat, 'longitude', s.lng,
    'sqft', p.sqft, 'year_built', p.year_built, 'lot_sqft', p.lot_sqft, 'style', p.style, 'on_file', p.parcel_id is not null
  ) order by s.grp, s.sale_date, s.parcel_id, s.sale_id), '[]'::jsonb)
  from s left join detroit_parcels p on p.parcel_id = s.parcel_id
$$;

create or replace function public.dispatch_detroit_copy() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from detroit_copy d where detroit_copy_due(d)) then return false; end if;
  perform net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/lookup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from app_config where key = 'cron_token')),
    body := '{"action":"detroit_copy"}'::jsonb,
    timeout_milliseconds := 120000
  );
  return true;
end $$;

do $$ declare f text; begin
  foreach f in array array['detroit_copy_due(public.detroit_copy)', 'detroit_copy_claim()', 'detroit_copy_page(text, jsonb, text)', 'detroit_copy_wait(text, integer, text)', 'detroit_copy_finish(text, integer)',
                           'detroit_sales_for(text, date, double precision, double precision)', 'dispatch_detroit_copy()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

select cron.schedule('detroit-copy', '* * * * *', $$select public.dispatch_detroit_copy()$$);
