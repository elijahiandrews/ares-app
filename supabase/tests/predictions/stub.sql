-- Just enough of the live database for migration 0074.
create schema auth;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true), '') $$;
create table public.app_config (key text primary key, value text);
create table public.parcel_values (parcel_id text primary key, address text not null, zip text not null, low_arv int, high_arv int, comps int, note text, priced_at timestamptz not null default now());
create table public.leads (id uuid primary key default gen_random_uuid(), user_id uuid not null, address text not null, zip text, parcel_id text);
create table public.deals (id uuid primary key default gen_random_uuid(), user_id uuid not null, address text not null, zip text, stage text default 'lead', arv_low int, arv_high int, answer jsonb, priced_at timestamptz);
grant usage on schema public, auth to anon, authenticated, service_role;
grant all on all tables in schema public to authenticated, service_role;
-- values saved before the migration
insert into public.parcel_values values ('A1.', '1 Sample St', '48201', 100000, 120000, 6, null, '2026-11-29'), ('A2.', '2 Sample St', '48201', null, null, null, 'no size', '2026-11-29');
insert into public.leads (user_id, address, zip, parcel_id) values
  ('00000000-0000-0000-0000-000000000001', '1 Sample St', '48201', 'A1.'), ('00000000-0000-0000-0000-000000000001', '3 Sample St', '48201', 'A3.'),
  ('00000000-0000-0000-0000-000000000001', '4 Sample St', '48201', 'A4.');
insert into public.deals (user_id, address, zip, arv_low, arv_high, priced_at) values
  ('00000000-0000-0000-0000-000000000001', '1 Sample St', '48201', 110000, 130000, now()), ('00000000-0000-0000-0000-000000000001', '3 Sample St', '48201', 70000, 90000, now());
