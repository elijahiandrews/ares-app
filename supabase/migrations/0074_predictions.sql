-- 0074: the prediction ledger (Yasuke Spec §2b, step 1; Elijah, 2026-12-27: "build step 1").
--
-- Why: `parcel_values` keeps one row per house and `deals` one value per deal, and both are overwritten at each
-- repricing. A value that is gone can't be graded when the house sells. From here on, every fixed-up value the agents
-- work out is also written here once, and stays as it was.
--
-- How: triggers on the two tables the agents save values to, so it covers the `agents` function that is live today and
-- every later one, with no function deploy. Saving a prediction can never stop a house from being valued.
--
-- Nationwide (Elijah, 2026-12-27: "saved values need to be the united states as a whole. not just detroit houses"): the
-- agents value only the houses on somebody's list, all of them in Detroit so far. So the `predict` function also works
-- through every place whose sales are loaded with prices and sizes, and saves one prediction for each house bought in the
-- last 12 months. A place added to `market_sales` later joins by itself the next day.
--
-- What a row says today: kind 'resale_price', `mid` = the fixed-up value (high_arv, the engine's middle estimate),
-- `low` = the cautious value the max offer uses (low_arv). `high` stays null: these are not an 80% range, which is
-- step 3's job. No address, person's name, account or deal id is stored, only the county's parcel number and the ZIP.
-- Server only. Nothing reads this table yet: no value, max offer, lead score or screen changes.

create table if not exists public.predictions (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('resale_price', 'days_to_resale', 'owner_sells')),
  parcel_id     text not null check (parcel_id <> ''),
  market        text not null default '',      -- `market_sales` key, or 'detroit' (its sales are read live); '' = work it out from the ZIP
  zip           text not null default '',
  after_sale    date,                          -- the purchase this follows (nationwide rows): one prediction per purchase
  low           numeric,
  mid           numeric,
  high          numeric,
  chance        numeric check (chance between 0 and 1),   -- yes/no predictions only
  method        text not null,                 -- 'v3'; 'before-ledger' = saved before this table, method not recorded
  basis         jsonb not null default '{}',   -- what it rests on: comps, spread, flipShare, newestSale
  source        text not null check (source in ('house', 'deal', 'purchase')),
  made_at       timestamptz not null default now(),
  grade_by      date not null,                 -- a sale after this date doesn't count for or against it
  -- the result, filled in once by the grader (step 2)
  actual        numeric,
  actual_on     date,
  actual_source text,
  graded_at     timestamptz,
  check (mid is not null or chance is not null),
  check (graded_at is null or (actual is not null and actual_on is not null))
);
create index if not exists predictions_house on public.predictions (parcel_id, kind, id desc);
create unique index if not exists predictions_purchase on public.predictions (market, parcel_id, after_sale, kind) where after_sale is not null;
create index if not exists predictions_open on public.predictions (grade_by) where graded_at is null;

alter table public.predictions enable row level security;
revoke all on public.predictions from public, anon, authenticated, service_role;
grant select, insert, update on public.predictions to service_role;

-- The value method the agents run. Change it with the deploy that changes the method.
insert into public.app_config (key, value) values ('value_method', 'v3') on conflict (key) do nothing;

-- ---------- a prediction never changes ----------
create or replace function public.predictions_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'predictions are never deleted' using errcode = '42501';
  end if;
  if old.graded_at is not null then
    raise exception 'this prediction is already graded' using errcode = '42501';
  end if;
  if (to_jsonb(new) - array['actual', 'actual_on', 'actual_source', 'graded_at'])
     is distinct from (to_jsonb(old) - array['actual', 'actual_on', 'actual_source', 'graded_at']) then
    raise exception 'a prediction can''t be changed after it is made' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists predictions_keep on public.predictions;
create trigger predictions_keep before update or delete on public.predictions
  for each row execute function public.predictions_keep();
drop trigger if exists predictions_keep_all on public.predictions;
create trigger predictions_keep_all before truncate on public.predictions
  for each statement execute function public.predictions_keep();

-- ---------- saving one ----------
-- The same numbers from the same method, still open, are the same prediction: no second row.
create or replace function public.prediction_market(p_zip text) returns text
language sql immutable set search_path = public as $$ select case when p_zip like '482%' then 'detroit' else '' end $$;

create or replace function public.save_resale_prediction(
  p_parcel text, p_zip text, p_low numeric, p_mid numeric, p_basis jsonb, p_source text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_method text := coalesce((select value from app_config where key = 'value_method'), 'unknown');
  last_one predictions%rowtype;
begin
  if coalesce(p_parcel, '') = '' or coalesce(p_mid, 0) <= 0 then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('prediction:' || p_parcel, 0));
  select * into last_one from predictions where parcel_id = p_parcel and kind = 'resale_price' and after_sale is null order by id desc limit 1;
  if found and last_one.low is not distinct from p_low and last_one.mid = p_mid and last_one.method = v_method
     and last_one.graded_at is null and last_one.grade_by >= current_date then
    return;
  end if;
  insert into predictions (kind, market, parcel_id, zip, low, mid, method, basis, source, grade_by)
  values ('resale_price', prediction_market(p_zip), p_parcel, coalesce(p_zip, ''), p_low, p_mid, v_method,
          jsonb_strip_nulls(coalesce(p_basis, '{}')), p_source, (current_date + interval '24 months')::date);
end $$;
revoke all on function public.save_resale_prediction(text, text, numeric, numeric, jsonb, text) from public, anon, authenticated;

create or replace function public.predict_from_house() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform save_resale_prediction(new.parcel_id, new.zip, new.low_arv, new.high_arv, jsonb_build_object('comps', new.comps), 'house');
  exception when others then
    raise warning 'predict_from_house: %', sqlerrm;   -- never stops a house from being valued
  end;
  return null;
end $$;
drop trigger if exists predict_from_house on public.parcel_values;
create trigger predict_from_house after insert or update on public.parcel_values
  for each row when (new.low_arv is not null and new.high_arv is not null)
  execute function public.predict_from_house();

-- Deals are re-checked weekly and carry the newer value. A signed-in user can write to their own deals, so only values
-- the server saved count; the parcel number comes from the lead the deal was made from (deals don't have one).
create or replace function public.predict_from_deal() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_parcel text;
  v jsonb := new.answer -> 'valuation';
  same boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then return null; end if;
  begin
    select l.parcel_id into v_parcel from leads l
      where l.user_id = new.user_id and l.address = new.address and l.zip is not distinct from new.zip and coalesce(l.parcel_id, '') <> ''
      limit 1;
    if v_parcel is null then return null; end if;
    -- the saved comps back these numbers only when they are the ones they produced
    same := v ->> 'lowArv' = new.arv_low::text and v ->> 'highArv' = new.arv_high::text;
    perform save_resale_prediction(v_parcel, new.zip, new.arv_low, new.arv_high,
      case when same then jsonb_build_object(
        'comps', jsonb_array_length(coalesce(v -> 'renovatedComps', '[]')),
        'spread', v -> 'spread',
        'flipShare', v -> 'flipShare',
        'newestSale', (select max(c ->> 'saleDate') from jsonb_array_elements(coalesce(v -> 'renovatedComps', '[]')) c))
      end, 'deal');
  exception when others then
    raise warning 'predict_from_deal: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists predict_from_deal on public.deals;
create trigger predict_from_deal after insert or update of arv_low, arv_high on public.deals
  for each row when (new.arv_low is not null and new.arv_high is not null)
  execute function public.predict_from_deal();

revoke all on function public.prediction_market(text) from public, anon, authenticated;
revoke all on function public.predictions_keep() from public, anon, authenticated;
revoke all on function public.predict_from_house() from public, anon, authenticated;
revoke all on function public.predict_from_deal() from public, anon, authenticated;

-- ---------- the values already saved ----------
-- Which method made each one isn't on the row (most predate value method v3), so they are marked 'before-ledger' and
-- graded apart. A house's value keeps the day it was priced. A deal's is dated today, because the row doesn't say when
-- the number last changed; only sales after today count for it.
insert into public.predictions (kind, market, parcel_id, zip, low, mid, method, basis, source, made_at, grade_by)
select 'resale_price', 'detroit', v.parcel_id, v.zip, v.low_arv, v.high_arv, 'before-ledger',
       jsonb_strip_nulls(jsonb_build_object('comps', v.comps)), 'house', v.priced_at, (v.priced_at + interval '24 months')::date
from public.parcel_values v
where v.low_arv is not null and v.high_arv > 0 and v.parcel_id <> ''
  and not exists (select 1 from public.predictions p where p.parcel_id = v.parcel_id and p.kind = 'resale_price');

insert into public.predictions (kind, market, parcel_id, zip, low, mid, method, source, grade_by)
select 'resale_price', 'detroit', x.parcel_id, coalesce(x.zip, ''), x.arv_low, x.arv_high, 'before-ledger', 'deal', (current_date + interval '24 months')::date
from (
  select distinct on (l.parcel_id) l.parcel_id, d.zip, d.arv_low, d.arv_high
  from public.deals d   -- every deal and shared value saved so far is a Detroit house (read 2026-12-27)
  join public.leads l on l.user_id = d.user_id and l.address = d.address and l.zip is not distinct from d.zip and coalesce(l.parcel_id, '') <> ''
  where d.arv_low is not null and d.arv_high > 0
  order by l.parcel_id, d.priced_at desc nulls last
) x
where not exists (select 1 from public.predictions p where p.parcel_id = x.parcel_id and p.kind = 'resale_price'
                  and (p.source = 'deal' or p.method <> 'before-ledger' or (p.low = x.arv_low and p.mid = x.arv_high)));

-- ---------- nationwide ----------
-- One row per place in `market_sales` that has sizes. `on` = false leaves a place out, with the reason.
create table if not exists public.prediction_markets (
  market    text primary key,
  "on"      boolean not null default true,
  by_town   boolean not null default false,   -- the file has no ZIP: the first part of the parcel id is the town
  same_kind boolean not null default false,   -- comps must be the same kind of house (facts.style)
  kinds     text[],                           -- only these kinds are predicted; null = all
  why       text
);
insert into public.prediction_markets (market, "on", by_town, same_kind, kinds, why) values
  ('nj-statewide', true, true, false, null, null),
  ('fl-statewide', true, false, true, array['SINGLE FAMILY'], 'condos, co-ops and mobile homes left out: the grade is for houses'),
  ('ny-nyc', true, false, true, array['ONE FAMILY DWELLINGS', 'TWO FAMILY DWELLINGS', 'THREE FAMILY DWELLINGS'], null),
  ('nv-washoe', false, false, false, null, 'the county''s sales page says the data is for the assessor''s use only')
on conflict (market) do nothing;

-- One row per ZIP (or town) in those places: where the work has got to, and when it is next due.
create table if not exists public.prediction_areas (
  market text not null references public.prediction_markets(market),
  area   text not null,
  after_parcel text not null default '',
  due_at timestamptz not null default now(),
  primary key (market, area)
);
create index if not exists prediction_areas_due on public.prediction_areas (due_at);

alter table public.prediction_markets enable row level security;
alter table public.prediction_areas enable row level security;
revoke all on public.prediction_markets, public.prediction_areas from public, anon, authenticated;
grant all on public.prediction_markets, public.prediction_areas to service_role;

-- Once a day: places and ZIPs that have been loaded since. New places join on their own.
create or replace function public.refresh_prediction_areas() returns void
language plpgsql security definer set search_path = public set statement_timeout = '110s' as $$
begin
  insert into prediction_markets (market)
  select m.market from (select distinct market from market_sales_loads union select distinct market from market_sales) m
  where exists (select 1 from market_sales s where s.market = m.market and s.sqft > 0)
  on conflict (market) do nothing;
  insert into prediction_areas (market, area)
  select distinct s.market, case when m.by_town then split_part(s.parcel_id, '_', 1) else s.zip end
  from market_sales s join prediction_markets m on m.market = s.market and m."on"
  where s.sqft > 0 and s.sale_date > current_date - 365 and coalesce(s.parcel_id, '') <> ''
    and (m.by_town or s.zip ~ '^[0-9]{5}$')
  on conflict (market, area) do nothing;
end $$;

-- The next batch: up to p_houses recent purchases in the area that has waited longest, and the sales to compare them with.
-- The area moves on as the batch is handed out; a batch that fails is met again a week later, when the area is next due.
create or replace function public.prediction_work(p_houses integer default 100) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a record;
  v_houses jsonb;
  v_sales jsonb;
  n integer;
  v_last text;
  b record;
begin
  select x.market, x.area, x.after_parcel, m.by_town, m.same_kind, m.kinds into a
  from prediction_areas x join prediction_markets m on m.market = x.market and m."on"
  where x.due_at <= now() order by x.due_at, md5(x.market || x.area) limit 1 for update of x skip locked;
  if not found then return null; end if;

  create temp table if not exists area_sales (like market_sales) on commit drop;
  truncate area_sales;
  if a.by_town then
    insert into area_sales select * from market_sales s where s.market = a.market and split_part(s.parcel_id, '_', 1) = a.area
      and s.sale_date between current_date - 760 and current_date;
  else
    insert into area_sales select * from market_sales s where s.market = a.market and s.zip = a.area
      and s.sale_date between current_date - 760 and current_date;
  end if;

  create temp table if not exists area_houses (like market_sales) on commit drop;
  truncate area_houses;
  insert into area_houses
  select t.* from (
    select distinct on (s.parcel_id) s.* from area_sales s where coalesce(s.parcel_id, '') > a.after_parcel order by s.parcel_id, s.sale_date desc, s.sale_key
  ) t
  where t.sale_date > current_date - 365 and t.price >= 1000 and t.sqft between 400 and 10000
    and coalesce(t.facts ->> 'style', '') not ilike 'vacant%'
    and (a.kinds is null or t.facts ->> 'style' = any(a.kinds))
    and not exists (select 1 from predictions p where p.market = a.market and p.parcel_id = t.parcel_id and p.after_sale = t.sale_date and p.kind = 'resale_price')
  order by t.parcel_id limit greatest(1, least(p_houses, 500));

  select count(*), max(parcel_id) into n, v_last from area_houses;
  if n < greatest(1, least(p_houses, 500)) then
    update prediction_areas set after_parcel = '', due_at = now() + interval '7 days' where market = a.market and area = a.area;
  else
    update prediction_areas set after_parcel = v_last where market = a.market and area = a.area;
  end if;

  -- where sales have a location, the ones just across the ZIP line count too
  select min(lat) - 0.024 s, max(lat) + 0.024 n, min(lng) - 0.034 w, max(lng) + 0.034 e into b from area_houses where lat is not null and lng is not null;
  if b.s is not null then
    insert into area_sales select * from market_sales s where s.market = a.market and s.lat between b.s and b.n and s.lng between b.w and b.e
      and s.zip is distinct from a.area and s.sale_date between current_date - 760 and current_date;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('p', parcel_id, 'd', sale_date, 'pr', price, 's', sqft, 'lat', lat, 'lng', lng, 'a', arms_length, 'b', buyer_business, 'v', seller_business, 'f', facts) order by parcel_id), '[]') into v_houses from area_houses;
  if n > 0 then
    select coalesce(jsonb_agg(jsonb_build_object('p', parcel_id, 'd', sale_date, 'pr', price, 's', sqft, 'lat', lat, 'lng', lng, 'a', arms_length, 'b', buyer_business, 'v', seller_business, 'f', facts)), '[]') into v_sales from area_sales where parcel_id is not null;
  end if;
  return jsonb_build_object('market', a.market, 'area', a.area, 'same_kind', a.same_kind, 'houses', v_houses, 'sales', coalesce(v_sales, '[]'));
end $$;

create or replace function public.save_home_predictions(p_market text, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into predictions (kind, market, parcel_id, after_sale, low, mid, method, basis, source, grade_by)
  select 'resale_price', p_market, r ->> 'parcel_id', (r ->> 'bought')::date, (r ->> 'low')::numeric, (r ->> 'mid')::numeric,
         coalesce((select value from app_config where key = 'value_method'), 'unknown'), jsonb_strip_nulls(coalesce(r -> 'basis', '{}')), 'purchase',
         (r ->> 'bought')::date + 730
  from jsonb_array_elements(p_rows) r
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.refresh_prediction_areas() from public, anon, authenticated;
revoke all on function public.prediction_work(integer) from public, anon, authenticated;
revoke all on function public.save_home_predictions(text, jsonb) from public, anon, authenticated;
grant execute on function public.refresh_prediction_areas() to service_role;
grant execute on function public.prediction_work(integer) to service_role;
grant execute on function public.save_home_predictions(text, jsonb) to service_role;

select public.refresh_prediction_areas();

-- Every minute, and only while an area is due: the `predict` function does one batch.
select cron.unschedule('predict-homes') where exists (select 1 from cron.job where jobname = 'predict-homes');
select cron.schedule('predict-homes', '* * * * *', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/predict',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) where exists (select 1 from public.prediction_areas a join public.prediction_markets m on m.market = a.market and m."on" where a.due_at <= now());
$$);
select cron.unschedule('prediction-areas') where exists (select 1 from cron.job where jobname = 'prediction-areas');
select cron.schedule('prediction-areas', '27 9 * * *', 'select public.refresh_prediction_areas()');
