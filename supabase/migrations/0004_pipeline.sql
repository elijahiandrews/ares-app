-- Deal pipeline, deal parties, activity/follow-ups, buyer network buy boxes, local rehab pricing, Scout leads.

-- Deals carry their own snapshot of the numbers (and the dated county sales behind them).
alter table public.deals
  add column if not exists stage text not null default 'analyzing',
  add column if not exists zip text,
  add column if not exists lat double precision,
  add column if not exists lng double precision,
  add column if not exists sqft integer,
  add column if not exists year_built integer,
  add column if not exists arv_low integer,
  add column if not exists arv_high integer,
  add column if not exists rehab integer,
  add column if not exists rehab_level text default 'medium',
  add column if not exists max_offer integer,
  add column if not exists offer_price integer,
  add column if not exists contract_price integer,
  add column if not exists assignment_price integer,
  add column if not exists assigned_buyer text,
  add column if not exists closed_at timestamptz,
  add column if not exists answer jsonb,
  add column if not exists notes text;

update public.deals set stage = case status when 'sent to buyers' then 'marketing' when 'packaging' then 'under_contract' else 'analyzing' end
where stage = 'analyzing' and status is not null;

alter table public.deals drop constraint if exists deals_stage_check;
alter table public.deals add constraint deals_stage_check
  check (stage in ('lead','analyzing','offer_sent','under_contract','marketing','assigned','at_title','closed','dead'));
alter table public.deals drop constraint if exists deals_rehab_level_check;
alter table public.deals add constraint deals_rehab_level_check check (rehab_level in ('light','medium','heavy'));
create unique index if not exists deals_user_address on public.deals (user_id, address);

-- Everyone on a deal: seller, buyer, title, attorney...
create table if not exists public.deal_parties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  deal_id uuid not null references public.deals on delete cascade,
  role text not null check (role in ('seller','buyer','title','attorney','agent','lender','other')),
  name text not null,
  phone text,
  email text,
  created_at timestamptz not null default now()
);
create index if not exists deal_parties_deal on public.deal_parties (deal_id);

-- What happened on a deal (calls, texts, emails, notes, stage changes, docs) and what's due (follow-ups).
create table if not exists public.deal_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  deal_id uuid not null references public.deals on delete cascade,
  kind text not null check (kind in ('call','text','email','note','stage','doc','offer','followup')),
  agent text,                -- scout, pricer, offer, matchmaker, envoy, logger, auditor, closer
  party text,                -- who it was with
  body text,
  due_at timestamptz,        -- follow-ups
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists deal_events_deal on public.deal_events (deal_id, created_at desc);
create index if not exists deal_events_due on public.deal_events (user_id, due_at) where kind = 'followup' and done_at is null;

-- Each buyer in the user's network can have a buy box.
alter table public.buyer_contacts
  add column if not exists zips text[] not null default '{}',
  add column if not exists max_price integer,
  add column if not exists strategy text,
  add column if not exists notes text,
  add column if not exists last_contacted_at timestamptz;
alter table public.buyer_contacts alter column user_id set default auth.uid();

-- Local repair pricing, $ per sq ft.
alter table public.profiles
  add column if not exists rehab_light integer not null default 25,
  add column if not exists rehab_medium integer not null default 40,
  add column if not exists rehab_heavy integer not null default 60;

-- Scout's leads.
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  parcel_id text not null,
  address text not null,
  zip text,
  lat double precision,
  lng double precision,
  owner text,
  owner_mailing text,
  signals text[] not null default '{}',
  score integer not null default 0,
  market text not null default 'off',          -- off | on
  list_price integer,
  status text not null default 'new' check (status in ('new','saved','dismissed','deal')),
  found_at timestamptz not null default now(),
  unique (user_id, parcel_id)
);

alter table public.deal_parties enable row level security;
alter table public.deal_events enable row level security;
alter table public.leads enable row level security;
create policy "own deal parties" on public.deal_parties for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own deal events" on public.deal_events for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own leads" on public.leads for all using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.deals alter column user_id set default auth.uid();
