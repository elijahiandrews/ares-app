-- Scale Plan fix A (2026-11-29): each house is valued once from county sales and shared by every account.
-- The value doesn't depend on anyone's buy box. Repairs, max offer and fit do, so each account's Analyst
-- applies its own buy box to this row with pure math (engine `offerFromShared`): no county calls, no re-reading
-- of the cached sales lists. Values are reused for 7 days, then re-priced from fresh county sales.
-- Service role only: the app keeps reading each user's own numbers on `leads` and `deals`, as before.
create table if not exists public.parcel_values (
  parcel_id text primary key,
  address text not null,
  zip text not null,
  sqft integer,
  year_built integer,
  lat double precision,
  lng double precision,
  low_arv integer,
  high_arv integer,
  comps integer,
  -- market evidence only: recent nearby investor buyers and the most active one
  buyers_nearby integer,
  top_buyer text,
  -- set when the county can't price the house (not in the parcel file, no size, too few renovated sales); numbers stay null
  note text,
  priced_at timestamptz not null default now()
);
create index if not exists parcel_values_zip on public.parcel_values (zip, priced_at desc);
alter table public.parcel_values enable row level security;
revoke all on public.parcel_values from anon, authenticated;
