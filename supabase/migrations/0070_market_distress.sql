-- 0070: shared distress records for every market: tax delinquency, tax sales and forfeitures, code violations,
-- vacancy, condemnations and demolitions, land bank holdings, foreclosure and sheriff sale lists.
-- Free public property records, loaded once and shared by every account (like market_parcels). Service role only.
-- Nothing reads this table yet: a signal reaches Scout only after it has its own row in the sell backtest
-- (RE-Bench "Distress read") and a change to Scout's rules, which the loader never makes.
-- Property records only. No owner or other personal names are stored here: a record joins to its house by
-- (market, parcel_id), or by address where the source has no parcel id.

create table if not exists public.market_distress (
  market       text not null,               -- the key the market's parcels or sales use: 'cook', 'oh-franklin', 'fl-statewide'
  kind         text not null,               -- tax_delinquent, tax_sale, code_violation, vacant, condemned, land_bank, foreclosure
  record_key   text not null,               -- the source's own id (case, bill year, list row); the parcel id when a source has one row per parcel
  parcel_id    text,
  address      text,
  zip          text,
  event_date   date,                        -- filed, cited, listed or first delinquent, as the source states; null when it gives none
  amount       numeric,                     -- dollars the source states (taxes owed, fine, judgment, opening bid); never estimated
  status       text,                        -- open, closed or the source's own word; null when it gives none
  source       text not null,               -- the loader source id, e.g. 'cook-tax-sale'
  data         jsonb not null default '{}', -- the source's other columns, without names of people
  source_as_of date not null,               -- the file or list date the row came from
  updated_at   timestamptz not null default now(),
  primary key (market, kind, record_key)
);
create index if not exists market_distress_parcel on public.market_distress (market, parcel_id);
create index if not exists market_distress_zip on public.market_distress (zip);
create index if not exists market_distress_recent on public.market_distress (market, kind, event_date desc);

alter table public.market_distress enable row level security;
revoke all on public.market_distress from anon, authenticated;
