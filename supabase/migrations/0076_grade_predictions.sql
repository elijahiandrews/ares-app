-- 0076: grading the predictions (Yasuke Spec §2b, step 2; Elijah, 2026-12-27: "build grading and run the job").
--
-- Every night each open resale prediction is compared with the sales loaded since. The first market sale of that house
-- after the prediction fills in its result, once. Nothing here changes a prediction, a value, a max offer or a screen.
--
-- What counts: an arm's-length sale at $10,000 or more, on or before `grade_by`.
--   Nationwide rows (made for a purchase, which was the house's newest sale we held that day): 60 days or more after it.
--   The sale must also have been loaded, or loaded again, since the prediction. A row with the price already paid is the
--   same deed listed twice.
--   Rows from the agents' own values: dated after the day the prediction was made.
-- `outcome.flip`: a prediction is a fixed-up price. A sale counts as fixed up under the value method's own rule
--   (`provenFlips`: 1.6x or more, $30,000 and $20 a sq ft gained, 60 days to 2 years after the purchase). Everything else
--   is scored apart, as sold without a clear rehab. That rule looks at the price, so the flip score leaves out rehabs that
--   sold badly: always read it next to the other one.
-- Detroit's sales aren't in `market_sales`: the `predict` function reads them from the city twice a week and passes them in.
-- Needs 0074. Server only, additive, safe to re-run.

alter table public.predictions add column if not exists outcome jsonb;   -- flip, paid, days: filled in with the result

create or replace function public.predictions_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'predictions are never deleted' using errcode = '42501';
  end if;
  if old.graded_at is not null then
    raise exception 'this prediction is already graded' using errcode = '42501';
  end if;
  if (to_jsonb(new) - array['actual', 'actual_on', 'actual_source', 'graded_at', 'outcome'])
     is distinct from (to_jsonb(old) - array['actual', 'actual_on', 'actual_source', 'graded_at', 'outcome']) then
    raise exception 'a prediction can''t be changed after it is made' using errcode = '42501';
  end if;
  return new;
end $$;

-- The agents value houses outside Detroit since 0073: name the market whose sales will grade them (engine
-- `autoValues.ts` AUTO_MARKETS and `coverage.ts`; add a place here when it is added there).
create or replace function public.prediction_market(p_zip text) returns text
language sql immutable set search_path = public as $$
  select case
    when p_zip !~ '^[0-9]{5}$' or p_zip is null then ''
    when p_zip like '482%' then 'detroit'
    when p_zip like '606%' then 'cook'
    when p_zip like '191%' then 'philadelphia'
    when left(p_zip, 3) in ('440', '441') then 'cuyahoga'
    when p_zip in ('23690', '23692', '23693', '23696', '23185', '23188') then 'va-york'
    when left(p_zip, 3) between '320' and '349' then 'fl-statewide'
    when left(p_zip, 3) between '206' and '219' then 'md-statewide'
    when left(p_zip, 3) between '070' and '089' then 'nj-statewide'
    when left(p_zip, 3) between '060' and '069' then 'ct-statewide'
    else '' end $$;

-- Two counties can use the same parcel number: "the same prediction again" now looks at the market too.
create or replace function public.save_resale_prediction(
  p_parcel text, p_zip text, p_low numeric, p_mid numeric, p_basis jsonb, p_source text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_method text := coalesce((select value from app_config where key = 'value_method'), 'unknown');
  v_market text := prediction_market(p_zip);
  last_one predictions%rowtype;
begin
  if coalesce(p_parcel, '') = '' or coalesce(p_mid, 0) <= 0 then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('prediction:' || v_market || ':' || p_parcel, 0));
  select * into last_one from predictions
    where parcel_id = p_parcel and kind = 'resale_price' and after_sale is null and market = v_market order by id desc limit 1;
  if found and last_one.low is not distinct from p_low and last_one.mid = p_mid and last_one.method = v_method
     and last_one.graded_at is null and last_one.grade_by >= current_date then
    return;
  end if;
  insert into predictions (kind, market, parcel_id, zip, low, mid, method, basis, source, grade_by)
  values ('resale_price', v_market, p_parcel, coalesce(p_zip, ''), p_low, p_mid, v_method,
          jsonb_strip_nulls(coalesce(p_basis, '{}')), p_source, (current_date + interval '24 months')::date);
end $$;

-- ---------- grading ----------
create table if not exists public.prediction_grade_runs (
  id      bigint generated always as identity primary key,
  ran_at  timestamptz not null default now(),
  market  text not null,
  graded  integer not null default 0,
  error   text
);
alter table public.prediction_grade_runs enable row level security;
revoke all on public.prediction_grade_runs from public, anon, authenticated;
grant select, insert on public.prediction_grade_runs to service_role;

-- One market. p_sales is only for a market whose sales aren't in `market_sales` (Detroit):
-- [{p: parcel, d: date, pr: price, a: arm's length}], two years of them, so a flip's purchase is in view.
create or replace function public.grade_predictions(p_market text, p_sales jsonb default null) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  create temp table if not exists grade_sales (parcel text, d date, price numeric, sqft numeric, arms boolean, loaded timestamptz) on commit drop;
  truncate grade_sales;
  if p_sales is not null then
    insert into grade_sales
    select r.p, r.d, r.pr, v.sqft, r.a, null
    from jsonb_to_recordset(p_sales) as r(p text, d date, pr numeric, a boolean)
    left join parcel_values v on v.parcel_id = r.p
    where coalesce(r.p, '') <> '' and r.d between current_date - 760 and current_date;
  else
    insert into grade_sales
    select s.parcel_id, s.sale_date, s.price, s.sqft, s.arms_length, s.loaded_at from market_sales s
    where s.market = p_market and s.sale_date between current_date - 760 and current_date and coalesce(s.parcel_id, '') <> '';
  end if;
  create index if not exists grade_sales_parcel on grade_sales (parcel, d);
  analyze grade_sales;

  with hit as (
    select p.id, s.d, s.price, s.sqft, coalesce(p.after_sale, b.d) bought, coalesce((p.basis ->> 'paid')::numeric, b.price) paid
    from predictions p
    cross join lateral (
      select g.* from grade_sales g
      where g.parcel = p.parcel_id and g.arms and g.price >= 10000 and g.d <= p.grade_by
        and case when p.after_sale is not null
                 then g.d >= p.after_sale + 60 and g.loaded > p.made_at and g.price is distinct from (p.basis ->> 'paid')::numeric
                 else g.d > (p.made_at at time zone 'UTC')::date end
      order by g.d, g.price desc limit 1
    ) s
    left join lateral (   -- the agents' rows don't name a purchase: the last one before the sale
      select g.d, g.price from grade_sales g
      where p.after_sale is null and g.parcel = p.parcel_id and g.price > 0 and g.d between s.d - 730 and s.d - 60
      order by g.d desc limit 1
    ) b on true
    where p.graded_at is null and p.kind = 'resale_price' and p.mid > 0
      and coalesce(nullif(p.market, ''), prediction_market(p.zip)) = p_market
  )
  update predictions p set
    actual = h.price, actual_on = h.d, graded_at = now(),
    actual_source = case when p_sales is null then 'market_sales' else 'county feed' end,
    outcome = jsonb_strip_nulls(jsonb_build_object(
      'flip', coalesce(h.d - h.bought between 60 and 730 and h.price >= 1.6 * h.paid
                       and h.price - h.paid >= greatest(30000, 20 * coalesce(h.sqft, 0)), false),
      'paid', h.paid, 'days', h.d - h.bought))
  from hit h where p.id = h.id;
  get diagnostics n = row_count;
  insert into prediction_grade_runs (market, graded) values (p_market, n);
  return n;
end $$;

-- Every place in `market_sales`; one that fails is logged and the rest go on.
create or replace function public.grade_all_predictions() returns integer
language plpgsql security definer set search_path = public as $$
declare m record; total integer := 0;
begin
  for m in select market from prediction_markets where "on" order by market loop
    begin
      total := total + grade_predictions(m.market);
    exception when others then
      insert into prediction_grade_runs (market, error) values (m.market, left(sqlerrm, 200));
    end;
  end loop;
  return total;
end $$;

-- The score. One line per place, method and kind of sale. A house predicted more than once counts once per method, on the
-- last prediction before its sale. `enough` is the spec's floor: under 30 graded, say "not enough graded yet".
create or replace view public.prediction_scores with (security_invoker = true) as
with last_one as (
  select distinct on (coalesce(nullif(market, ''), prediction_market(zip)), parcel_id, actual_on, method)
    coalesce(nullif(market, ''), prediction_market(zip)) market, method, coalesce((outcome ->> 'flip')::boolean, false) flip, low, mid, actual
  from public.predictions where graded_at is not null and kind = 'resale_price'
  order by coalesce(nullif(market, ''), prediction_market(zip)), parcel_id, actual_on, method, made_at desc, id desc
)
select market, method, case when flip then 'fixed up' else 'not clearly fixed up' end sold_as, count(*) graded,
  round((percentile_cont(0.5) within group (order by abs(mid - actual) / actual))::numeric, 3) median_miss,
  round((percentile_cont(0.5) within group (order by (mid - actual) / actual))::numeric, 3) median_lean,   -- above 0 = too high
  round(avg((abs(mid - actual) <= 0.1 * actual)::int), 3) within_10,
  round(avg((abs(mid - actual) <= 0.2 * actual)::int), 3) within_20,
  round(avg((low >= 1.15 * actual)::int), 3) low_over_15,   -- the costly miss
  count(*) >= 30 enough
from last_one group by 1, 2, 3;

revoke all on public.prediction_scores from public, anon, authenticated;
grant select on public.prediction_scores to service_role;
revoke all on function public.grade_predictions(text, jsonb) from public, anon, authenticated;
revoke all on function public.grade_all_predictions() from public, anon, authenticated;
revoke all on function public.prediction_market(text) from public, anon, authenticated;
grant execute on function public.grade_predictions(text, jsonb) to service_role;
grant execute on function public.grade_all_predictions() to service_role;
grant execute on function public.prediction_market(text) to service_role;

select cron.unschedule('grade-predictions') where exists (select 1 from cron.job where jobname = 'grade-predictions');
select cron.schedule('grade-predictions', '37 9 * * *', 'select public.grade_all_predictions()');
-- Detroit: Wednesday and Sunday, from the city's own sales
select cron.unschedule('grade-detroit') where exists (select 1 from cron.job where jobname = 'grade-detroit');
select cron.schedule('grade-detroit', '47 9 * * 0,3', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/predict',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"grade_detroit"}'::jsonb,
    timeout_milliseconds := 120000
  );
$$);
