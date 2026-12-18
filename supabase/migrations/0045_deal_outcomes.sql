-- RELLM phase 1b (project doc "RELLM Spec" §2a, §6; desk feature 6, outcome capture): after a deal closes, the user
-- records what really happened. Each number goes into account_calibration next to our estimate, which is how the
-- account's brain learns its real repair costs and resale values. Calibration applies only at 3+ closed deals and is
-- always shown as a visible line; it never changes the max offer formula.
--
-- record_outcome(deal, price paid, actual repairs, resale price, closed on): the caller's own desk only (my_desk()).
-- A number left blank is skipped; re-recording a deal replaces its earlier numbers. Returns how many were saved.

-- record_outcome writes a deal_events row of kind 'outcome', which 0012's check didn't allow. Applied live with this
-- line on 2026-12-17; added here so a fresh database matches live.
alter table public.deal_events drop constraint if exists deal_events_kind_check;
alter table public.deal_events add constraint deal_events_kind_check
  check (kind in ('call','text','email','note','stage','doc','offer','followup','scan','price','match','draft','alert','brief','outcome'));

create or replace function public.record_outcome(
  p_deal uuid,
  p_paid numeric default null,
  p_rehab numeric default null,
  p_resale numeric default null,
  p_closed date default current_date
) returns int
language plpgsql security definer set search_path = public as $$
declare
  d record;
  n int := 0;
begin
  select id, user_id, rehab, arv_low, contract_price, stage into d from public.deals where id = p_deal;
  if d.id is null or d.user_id <> public.my_desk() then
    raise exception 'not your deal' using errcode = '42501';
  end if;
  if d.stage <> 'closed' then
    raise exception 'mark the deal closed first' using errcode = '22023';
  end if;
  if p_closed is null or p_closed > current_date + 1 then
    raise exception 'closing date can''t be in the future' using errcode = '22023';
  end if;

  -- repairs: our estimate vs what the rehab really cost
  if coalesce(p_rehab, 0) > 0 and coalesce(d.rehab, 0) > 0 then
    insert into public.account_calibration (user_id, deal_id, metric, estimate, actual, closed_at)
    values (d.user_id, d.id, 'rehab', d.rehab, p_rehab, p_closed)
    on conflict (user_id, deal_id, metric) do update set estimate = excluded.estimate, actual = excluded.actual, closed_at = excluded.closed_at;
    n := n + 1;
  end if;

  -- fixed-up value: our low value (the max offer's input) vs the real resale
  if coalesce(p_resale, 0) > 0 and coalesce(d.arv_low, 0) > 0 then
    insert into public.account_calibration (user_id, deal_id, metric, estimate, actual, closed_at)
    values (d.user_id, d.id, 'arv', d.arv_low, p_resale, p_closed)
    on conflict (user_id, deal_id, metric) do update set estimate = excluded.estimate, actual = excluded.actual, closed_at = excluded.closed_at;
    n := n + 1;
  end if;

  -- the price paid is kept on the deal (it's the accepted price when none was recorded)
  if coalesce(p_paid, 0) > 0 and d.contract_price is null then
    update public.deals set contract_price = p_paid where id = d.id;
  end if;

  insert into public.deal_events (user_id, deal_id, agent, kind, body)
  values (d.user_id, d.id, 'closer', 'outcome',
    'Recorded what happened:' ||
    coalesce(' paid $' || to_char(p_paid, 'FM999,999,999'), '') ||
    coalesce(' · repairs $' || to_char(p_rehab, 'FM999,999,999'), '') ||
    coalesce(' · resold $' || to_char(p_resale, 'FM999,999,999'), ''));
  return n;
end $$;

revoke all on function public.record_outcome(uuid, numeric, numeric, numeric, date) from public, anon;
grant execute on function public.record_outcome(uuid, numeric, numeric, numeric, date) to authenticated;
