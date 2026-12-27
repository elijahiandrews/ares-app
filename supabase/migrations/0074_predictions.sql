-- 0074: the prediction ledger (Yasuke Spec §2b, step 1; Elijah, 2026-12-27: "build step 1").
--
-- Why: `parcel_values` keeps one row per house and `deals` one value per deal, and both are overwritten at each
-- repricing. A value that is gone can't be graded when the house sells. From here on, every fixed-up value the agents
-- work out is also written here once, and stays as it was.
--
-- How: triggers on the two tables the agents save values to, so it covers the `agents` function that is live today and
-- every later one, with no function deploy. Saving a prediction can never stop a house from being valued.
--
-- What a row says today: kind 'resale_price', `mid` = the fixed-up value (high_arv, the engine's middle estimate),
-- `low` = the cautious value the max offer uses (low_arv). `high` stays null: these are not an 80% range, which is
-- step 3's job. No address, person's name, account or deal id is stored, only the county's parcel number and the ZIP.
-- Server only. Nothing reads this table yet: no value, max offer, lead score or screen changes.

create table if not exists public.predictions (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('resale_price', 'days_to_resale', 'owner_sells')),
  parcel_id     text not null check (parcel_id <> ''),
  zip           text not null default '',      -- names the market (engine coverage.ts)
  low           numeric,
  mid           numeric,
  high          numeric,
  chance        numeric check (chance between 0 and 1),   -- yes/no predictions only
  method        text not null,                 -- 'v3'; 'before-ledger' = saved before this table, method not recorded
  basis         jsonb not null default '{}',   -- what it rests on: comps, spread, flipShare, newestSale
  source        text not null check (source in ('house', 'deal')),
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
  select * into last_one from predictions where parcel_id = p_parcel and kind = 'resale_price' order by id desc limit 1;
  if found and last_one.low is not distinct from p_low and last_one.mid = p_mid and last_one.method = v_method
     and last_one.graded_at is null and last_one.grade_by >= current_date then
    return;
  end if;
  insert into predictions (kind, parcel_id, zip, low, mid, method, basis, source, grade_by)
  values ('resale_price', p_parcel, coalesce(p_zip, ''), p_low, p_mid, v_method,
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

revoke all on function public.predictions_keep() from public, anon, authenticated;
revoke all on function public.predict_from_house() from public, anon, authenticated;
revoke all on function public.predict_from_deal() from public, anon, authenticated;

-- ---------- the values already saved ----------
-- Which method made each one isn't on the row (most predate value method v3), so they are marked 'before-ledger' and
-- graded apart. A house's value keeps the day it was priced. A deal's is dated today, because the row doesn't say when
-- the number last changed; only sales after today count for it.
insert into public.predictions (kind, parcel_id, zip, low, mid, method, basis, source, made_at, grade_by)
select 'resale_price', v.parcel_id, v.zip, v.low_arv, v.high_arv, 'before-ledger',
       jsonb_strip_nulls(jsonb_build_object('comps', v.comps)), 'house', v.priced_at, (v.priced_at + interval '24 months')::date
from public.parcel_values v
where v.low_arv is not null and v.high_arv > 0 and v.parcel_id <> ''
  and not exists (select 1 from public.predictions p where p.parcel_id = v.parcel_id and p.kind = 'resale_price');

insert into public.predictions (kind, parcel_id, zip, low, mid, method, source, grade_by)
select 'resale_price', x.parcel_id, coalesce(x.zip, ''), x.arv_low, x.arv_high, 'before-ledger', 'deal', (current_date + interval '24 months')::date
from (
  select distinct on (l.parcel_id) l.parcel_id, d.zip, d.arv_low, d.arv_high
  from public.deals d
  join public.leads l on l.user_id = d.user_id and l.address = d.address and l.zip is not distinct from d.zip and coalesce(l.parcel_id, '') <> ''
  where d.arv_low is not null and d.arv_high > 0
  order by l.parcel_id, d.priced_at desc nulls last
) x
where not exists (select 1 from public.predictions p where p.parcel_id = x.parcel_id and p.kind = 'resale_price'
                  and (p.source = 'deal' or p.method <> 'before-ledger' or (p.low = x.arv_low and p.mid = x.arv_high)));
