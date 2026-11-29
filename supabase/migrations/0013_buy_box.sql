-- Buy box (2026-11-28): investor or first-time homebuyer mode, plus property filters.
-- profiles.min_fee is now the investor's profit target per deal (it replaces the wholesale fee).
alter table public.profiles
  add column if not exists mode text not null default 'investor' check (mode in ('investor', 'homebuyer')),
  add column if not exists max_budget integer check (max_budget is null or max_budget > 0),
  add column if not exists sqft_min integer check (sqft_min is null or sqft_min > 0),
  add column if not exists sqft_max integer check (sqft_max is null or sqft_max > 0),
  add column if not exists year_built_min integer check (year_built_min is null or year_built_min between 1800 and 2100),
  add column if not exists off_market boolean not null default false; -- homebuyer mode: opt in to off-market owners (investors always get them)
comment on column public.profiles.min_fee is 'Investor profit target per deal (was the wholesale fee).';
