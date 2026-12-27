-- Deal closeout (Elijah, 2026-12-27: "add this before launch"): what happened when a deal ends, whichever way it ends.
-- Until now only a closed deal could be recorded (record_outcome, 0045/0046). County records show the sales that
-- happened; they never show an offer a seller turned down, why, or what shape the house was in.
--
-- deal_closeouts: one row per deal and way it ended. A refused offer stays on file if the deal is reopened and closes.
--   The server works out which way it ended from the deal's stage, and saves the figures the desk was working from
--   (value, repairs, max offer, offer) once, the first time, so a later repricing can't change them.
-- save_closeout(): the only way to write a row. A deal that fell apart is moved to dead in the same step.
--
-- The desk's own record: row-level security by desk, deleted with the deal and by Settings' reset. Nothing here is used
-- to train anything or shown to another desk. No name, phone, email, address or free text is stored in the table.
-- Additive and safe to re-run.

create table if not exists public.deal_closeouts (
  deal_id uuid not null references public.deals on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  ended text not null check (ended in ('closed', 'refused', 'fell_through')),
  reason text check (reason in ('price', 'not_selling', 'sold_elsewhere', 'no_answer', 'condition', 'title', 'financing', 'seller_backed_out', 'no_buyer', 'other')),
  condition text check (condition in ('light', 'medium', 'heavy')),
  seller_price numeric check (seller_price > 0 and seller_price < 1000000000),
  paid numeric check (paid > 0 and paid < 1000000000),
  repairs numeric check (repairs >= 0 and repairs < 1000000000),
  resale numeric check (resale > 0 and resale < 1000000000),
  ended_on date not null default current_date,
  -- what the desk was working from when it ended
  est_value_low numeric,
  est_value_high numeric,
  est_repairs numeric,
  est_level text,
  max_offer numeric,
  offer_price numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (deal_id, ended)
);
create index if not exists deal_closeouts_user on public.deal_closeouts (user_id, updated_at desc);

alter table public.deal_closeouts enable row level security;
drop policy if exists "desk reads its closeouts" on public.deal_closeouts;
create policy "desk reads its closeouts" on public.deal_closeouts for select to authenticated using (user_id = (select public.my_desk()));
drop policy if exists "desk resets its closeouts" on public.deal_closeouts;
create policy "desk resets its closeouts" on public.deal_closeouts for delete to authenticated
  using (user_id = (select public.my_desk()) and (select public.desk_can_write()));
revoke all on public.deal_closeouts from anon, authenticated;
grant select, delete on public.deal_closeouts to authenticated;
grant all on public.deal_closeouts to service_role;

create or replace function public.save_closeout(
  p_deal uuid,
  p_reason text default null,
  p_condition text default null,
  p_seller_price numeric default null,
  p_paid numeric default null,
  p_repairs numeric default null,
  p_resale numeric default null,
  p_closed date default current_date
) returns text
language plpgsql security definer set search_path = public as $$
declare
  d record;
  v_ended text;
  v_live boolean;
begin
  if not public.desk_can_write() then
    raise exception 'Viewers can''t change the desk.' using errcode = '42501';
  end if;
  select * into d from public.deals where id = p_deal for update;
  if d.id is null or d.user_id is distinct from public.my_desk() then
    raise exception 'not your deal' using errcode = '42501';
  end if;

  v_live := d.stage not in ('closed', 'dead');
  v_ended := case
    when d.stage = 'closed' then 'closed'
    when d.stage = 'offer_sent' then 'refused'
    when d.stage in ('under_contract', 'marketing', 'assigned', 'at_title') then 'fell_through'
    when d.stage = 'dead' and d.contract_price is not null then 'fell_through'
    when d.stage = 'dead' and d.offer_price is not null then 'refused'
  end;
  if v_ended is null then
    raise exception 'no offer on this deal' using errcode = '22023';
  end if;
  if v_ended <> 'closed' and p_reason is null then
    raise exception 'pick a reason' using errcode = '22023';
  end if;

  -- the desk's track record (repairs and resale against our estimates) keeps working exactly as before
  if v_ended = 'closed' then
    if p_closed is null or p_closed > current_date + 1 then
      raise exception 'closing date can''t be in the future' using errcode = '22023';
    end if;
    if coalesce(p_paid, 0) > 0 or coalesce(p_repairs, 0) > 0 or coalesce(p_resale, 0) > 0 then
      perform public.record_outcome(p_deal, p_paid, p_repairs, p_resale, p_closed);
    end if;
  end if;

  insert into public.deal_closeouts as c
    (deal_id, user_id, ended, reason, condition, seller_price, paid, repairs, resale, ended_on,
     est_value_low, est_value_high, est_repairs, est_level, max_offer, offer_price)
  values
    (d.id, d.user_id, v_ended,
     case when v_ended <> 'closed' then p_reason end,
     p_condition,
     case when v_ended <> 'closed' then p_seller_price end,
     case when v_ended = 'closed' then coalesce(p_paid, d.contract_price) end,
     case when v_ended = 'closed' then p_repairs end,
     case when v_ended = 'closed' then p_resale end,
     case when v_ended = 'closed' then p_closed else current_date end,
     d.arv_low, d.arv_high, d.rehab, d.rehab_level, d.max_offer, d.offer_price)
  on conflict (deal_id, ended) do update set
    reason = coalesce(excluded.reason, c.reason),
    condition = coalesce(excluded.condition, c.condition),
    seller_price = case when v_ended = 'closed' then null else excluded.seller_price end,
    paid = coalesce(excluded.paid, c.paid),
    repairs = coalesce(excluded.repairs, c.repairs),
    resale = coalesce(excluded.resale, c.resale),
    ended_on = case when v_live or v_ended = 'closed' then excluded.ended_on else c.ended_on end,
    -- a reopened deal that ends the same way again is a new offer; a correction keeps the first figures
    est_value_low = case when v_live then excluded.est_value_low else c.est_value_low end,
    est_value_high = case when v_live then excluded.est_value_high else c.est_value_high end,
    est_repairs = case when v_live then excluded.est_repairs else c.est_repairs end,
    est_level = case when v_live then excluded.est_level else c.est_level end,
    max_offer = case when v_live then excluded.max_offer else c.max_offer end,
    offer_price = case when v_live then excluded.offer_price else c.offer_price end,
    updated_at = now();

  if v_live then
    update public.deals set stage = 'dead', next_step = null, updated_at = now() where id = d.id;
    insert into public.deal_events (user_id, deal_id, agent, kind, body) values (d.user_id, d.id, 'auditor', 'stage', 'Moved to Dead');
  end if;
  if v_ended <> 'closed' then
    insert into public.deal_events (user_id, deal_id, agent, kind, body)
    values (d.user_id, d.id, 'closer', 'outcome',
      case v_ended when 'refused' then 'Offer didn''t work out: ' else 'Deal fell through: ' end ||
      case p_reason
        when 'price' then 'price too low'
        when 'not_selling' then 'not selling now'
        when 'sold_elsewhere' then 'sold to someone else'
        when 'no_answer' then 'never answered'
        when 'condition' then 'the house''s condition'
        when 'title' then 'title or liens'
        when 'financing' then 'money fell through'
        when 'seller_backed_out' then 'seller backed out'
        when 'no_buyer' then 'no buyer found'
        else 'something else' end ||
      coalesce(' · they wanted $' || to_char(p_seller_price, 'FM999,999,999'), ''));
  end if;
  return v_ended;
end $$;

revoke all on function public.save_closeout(uuid, text, text, numeric, numeric, numeric, numeric, date) from public, anon;
grant execute on function public.save_closeout(uuid, text, text, numeric, numeric, numeric, numeric, date) to authenticated;
