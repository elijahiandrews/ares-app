-- Just enough of the live database for migration 0074.
create schema auth;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true), '') $$;
create table public.app_config (key text primary key, value text);
create table public.parcel_values (parcel_id text primary key, address text not null, zip text not null, low_arv int, high_arv int, comps int, note text, priced_at timestamptz not null default now(), sqft int);
create table public.leads (id uuid primary key default gen_random_uuid(), user_id uuid not null, address text not null, zip text, parcel_id text);
create table public.deals (id uuid primary key default gen_random_uuid(), user_id uuid not null, address text not null, zip text, stage text default 'lead', arv_low int, arv_high int, answer jsonb, priced_at timestamptz);
grant usage on schema public, auth to anon, authenticated, service_role;
grant all on all tables in schema public to authenticated, service_role;
create schema cron; create schema net;
create table cron.job (jobid serial, jobname text, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n; select true $$;
create table net.calls (url text);
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls values (url); select 1::bigint $$;
create table public.market_sales (market text not null, sale_key text not null, parcel_id text, address text not null, street text not null, zip text not null default '', sale_date date not null, price numeric not null, sqft numeric, lat double precision, lng double precision, arms_length boolean not null, buyer_business boolean not null default false, seller_business boolean not null default false, facts jsonb, loaded_at timestamptz not null default now(), primary key (market, sale_key));
create table public.market_sales_loads (market text not null, quarter_start date not null, primary key (market, quarter_start));
-- made-up sales: five states, one with no sizes, one whose terms rule it out
create function public.fake(m text, z text, n int, sz numeric, pre text default 'P', f jsonb default null, la double precision default null) returns void language sql as $$
  insert into market_sales (market, sale_key, parcel_id, address, street, zip, sale_date, price, sqft, lat, lng, arms_length, facts)
  select m, pre || i || z, pre || lpad(i::text, 4, '0'), i || ' Sample St', i || ' SAMPLE', z, current_date - 10 - i, 200000 + i, sz, la, case when la is not null then -87.7 end, true, f from generate_series(1, n) i $$;
select fake('ma-statewide', '02301', 5, 1200), fake('ok-tulsa', '74101', 3, 1200), fake('co-statewide', '80201', 4, null), fake('nv-washoe', '89501', 4, 1200),
  fake('nj-statewide', '', 2, 1200, '0101_'), fake('nj-statewide', 'x', 2, 1200, '0202_'), fake('fl-statewide', '33601', 2, 1200, 'S', '{"style":"SINGLE FAMILY"}'), fake('fl-statewide', '33601', 2, 900, 'C', '{"style":"CONDOMINIUM"}'),
  fake('cook', '60620', 2, 1200, 'A', null, 41.8), fake('cook', '60621', 2, 1200, 'B', null, 41.81), fake('cook', '60699', 2, 1200, 'Z', null, 42.5);
-- values saved before the migration
insert into public.parcel_values values ('A1.', '1 Sample St', '48201', 100000, 120000, 6, null, '2026-11-29'), ('A2.', '2 Sample St', '48201', null, null, null, 'no size', '2026-11-29');
insert into public.leads (user_id, address, zip, parcel_id) values
  ('00000000-0000-0000-0000-000000000001', '1 Sample St', '48201', 'A1.'), ('00000000-0000-0000-0000-000000000001', '3 Sample St', '48201', 'A3.'),
  ('00000000-0000-0000-0000-000000000001', '4 Sample St', '48201', 'A4.');
insert into public.deals (user_id, address, zip, arv_low, arv_high, priced_at) values
  ('00000000-0000-0000-0000-000000000001', '1 Sample St', '48201', 110000, 130000, now()), ('00000000-0000-0000-0000-000000000001', '3 Sample St', '48201', 70000, 90000, now());
