-- A.R.E.S. app: first schema.
-- Every user-owned table has row-level security so one customer can never read another's data.

create extension if not exists "pgcrypto";

-- Onboarding answers: everything the agents need to produce results.
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text,
  email text,
  phone text,                          -- turns on call listening
  call_listening boolean not null default false,
  home_state text,                     -- contracts and disclosures follow this state
  markets text[] not null default '{}',-- ZIP codes or city names they buy in
  strategy text check (strategy in ('wholesale','flip','rental')),
  price_min integer,
  price_max integer,
  property_types text[] not null default '{single_family}',
  min_fee integer not null default 10000,
  buyer_percent_of_arv numeric(4,3) not null default 0.700,
  onboarded_at timestamptz,
  created_at timestamptz not null default now()
);

-- One row per address the user typed in, with the three answers.
create table public.searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  address text not null,
  zip text,
  low_arv integer,
  high_arv integer,
  max_offer integer,
  answer jsonb,                        -- full DealAnswer from @ares/engine, comps included
  created_at timestamptz not null default now()
);

-- A deal the user chose to work (Scout/Envoy/Logger/Auditor/Closer act on these).
create table public.deals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  search_id uuid references public.searches on delete set null,
  address text not null,
  status text not null default 'new'
    check (status in ('new','contacted','talking','buyer_price','offer_sent','under_contract','closed','dead')),
  buyer_price integer,                 -- a real buyer's as-is number
  next_step text,
  next_step_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Buyers: shared market data from deed records (readable by all signed-in users).
create table public.buyers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,           -- normalized deed name
  market text not null,                -- e.g. 'detroit-mi'
  purchases_12mo integer not null default 0,
  avg_price integer,
  last_purchase date,
  updated_at timestamptz not null default now()
);

-- A user's own contact details for a buyer (found, uploaded or typed), private to that user.
create table public.buyer_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  buyer_id uuid references public.buyers on delete set null,
  name text not null,
  email text,
  phone text,
  source text,                         -- URL or "uploaded by user"
  opted_in boolean not null default false,
  do_not_contact boolean not null default false,
  created_at timestamptz not null default now()
);

-- Every call (call listening) and its transcript, for Logger.
create table public.calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  deal_id uuid references public.deals on delete set null,
  direction text check (direction in ('inbound','outbound')),
  other_party text,
  started_at timestamptz,
  duration_seconds integer,
  recording_url text,
  transcript text,
  summary text,
  created_at timestamptz not null default now()
);

-- Every agent decision: what it saw, which rule it applied, who approved.
create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  agent text not null,                 -- pricer, offer, matchmaker, scout, envoy, logger, auditor, closer
  deal_id uuid references public.deals on delete set null,
  action text not null,
  inputs jsonb,
  result jsonb,
  approved_by_user boolean,
  created_at timestamptz not null default now()
);

-- Row-level security
alter table public.profiles enable row level security;
alter table public.searches enable row level security;
alter table public.deals enable row level security;
alter table public.buyers enable row level security;
alter table public.buyer_contacts enable row level security;
alter table public.calls enable row level security;
alter table public.audit_log enable row level security;

create policy "own profile" on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());
create policy "own searches" on public.searches for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own deals" on public.deals for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own buyer contacts" on public.buyer_contacts for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own calls" on public.calls for select using (user_id = auth.uid());
create policy "own audit log" on public.audit_log for select using (user_id = auth.uid());
create policy "buyers readable when signed in" on public.buyers for select to authenticated using (true);
-- buyers, calls and audit_log are written only by the server (service role), never by the app.
