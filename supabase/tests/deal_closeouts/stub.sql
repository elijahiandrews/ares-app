-- The few objects 0075 leans on, as they are live. record_outcome itself is read from 0046 by run.sh.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create function public.my_desk() returns uuid language sql stable as $$ select auth.uid() $$;
create function public.desk_can_write() returns boolean language sql stable as $$ select coalesce(current_setting('test.viewer', true), '') <> 'yes' $$;
create table public.deals (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users on delete cascade, stage text not null, next_step text,
  arv_low int, arv_high int, rehab int, rehab_level text, max_offer int, offer_price int, contract_price int, updated_at timestamptz default now());
create table public.deal_events (id uuid primary key default gen_random_uuid(), user_id uuid, deal_id uuid references public.deals on delete cascade, agent text, kind text, body text, created_at timestamptz default now());
create table public.account_calibration (id uuid primary key default gen_random_uuid(), user_id uuid not null, deal_id uuid references public.deals on delete cascade, metric text not null,
  estimate numeric not null, actual numeric not null, closed_at date not null, unique (user_id, deal_id, metric));
