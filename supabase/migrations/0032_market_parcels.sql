-- 0032: shared parcels and deals for markets beyond Detroit (Florida statewide, Cook County).
-- Free public records, loaded once and shared by every account (like parcel_values). Service role only:
-- users see these through the agents' leads and deals, never by reading the tables directly.

create table if not exists public.market_parcels (
  market       text not null,               -- 'cook', 'florida:23' (DOR county number)
  parcel_id    text not null,
  value        numeric not null,            -- county market value (Florida just value; Cook assessed / level)
  owner        text,
  zip          text,
  use_kind     text,                        -- RESIDENTIAL-IMPROVED, COMMERCIAL-VACANT, ...
  year_built   int,
  data         jsonb not null,              -- the engine's LandParcel, as built by the market's source
  source_as_of date not null,               -- the roll or file date the row came from
  updated_at   timestamptz not null default now(),
  primary key (market, parcel_id)
);
create index if not exists market_parcels_value on public.market_parcels (market, value desc);
create index if not exists market_parcels_zip on public.market_parcels (zip);
create index if not exists market_parcels_new_builds on public.market_parcels (year_built) where year_built >= 2023;

create table if not exists public.market_deals (
  market       text not null,
  deal_key     text not null,               -- deed / clerk number, or buyer|date|price
  sale_date    date not null,
  price        numeric not null,
  buyer        text not null,
  zip          text,
  data         jsonb not null,              -- the engine's LandDeal
  source_as_of date not null,
  updated_at   timestamptz not null default now(),
  primary key (market, deal_key)
);
create index if not exists market_deals_recent on public.market_deals (market, sale_date desc);
create index if not exists market_deals_buyer on public.market_deals (buyer);

alter table public.market_parcels enable row level security;
alter table public.market_deals enable row level security;
revoke all on public.market_parcels from anon, authenticated;
revoke all on public.market_deals from anon, authenticated;
