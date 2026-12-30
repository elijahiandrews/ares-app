-- What the AI test user's lost deals asked for (Dec 30, 2026; project doc "Test User"). Safe before or after the merge.
-- 1. A deal can hold the contractor's own bid. Null: repairs come from the desk's price per sq ft, as before.
-- 2. Changing a repair price reaches saved leads and deals: the two rescore functions take repairs too. Rows without
--    `rehab` keep the saved repairs, so the functions live today keep working.
-- 3. Leads that fit only once someone has seen the house (max offer $0 at a full gut) are queued into Deals too.
-- Undo: rescore_leads from 0014, rescore_deals from 0068, account_next_due from 0079. The column can stay.

alter table public.deals add column if not exists repair_bid integer check (repair_bid is null or repair_bid >= 0);

create or replace function public.rescore_leads(rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  with r as (
    select * from jsonb_to_recordset(rows) as x(id uuid, rehab integer, max_offer integer, fits_box boolean, price_note text)
  )
  update public.leads l
     set rehab = coalesce(r.rehab, l.rehab), max_offer = r.max_offer, fits_box = r.fits_box, price_note = r.price_note
    from r
   where l.id = r.id and l.user_id = auth.uid();
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.rescore_deals(rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  with r as (
    select * from jsonb_to_recordset(rows) as x(id uuid, rehab integer, max_offer integer, buyer_price integer)
  )
  update public.deals d
     set rehab = coalesce(r.rehab, d.rehab), max_offer = r.max_offer, buyer_price = r.buyer_price
    from r
   where d.id = r.id and d.user_id = auth.uid() and d.stage in ('lead', 'analyzing', 'offer_sent');
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.account_next_due(p_user uuid, p_hold timestamptz default now())
returns timestamptz language sql stable security definer set search_path = public as $$
  with p as (select * from public.profiles where id = p_user and onboarded_at is not null and markets <> '{}'),
  morning as (  -- 6 AM Detroit today; accounts are spread over the first 20 minutes
    select (date_trunc('day', now() at time zone 'America/Detroit') + interval '6 hours') at time zone 'America/Detroit'
           + (abs(hashtext(p_user::text)::bigint) % 1200) * interval '1 second' as at
  ),
  adds as (  -- homes added in the last 24 hours (engine HOMES_PER_DAY = 5; only homebuyers have a daily limit)
    select count(*) as n, min(created_at) as first from public.deal_events
    where user_id = p_user and agent = 'offer' and kind = 'stage' and created_at > now() - interval '24 hours'
  )
  select min(x.at) from (
    -- the morning run: the brief, and reminders that depend on the day
    select case when p.agents_ran_at < m.at and now() >= m.at then greatest(now(), p_hold)
                when now() < m.at then m.at else m.at + interval '1 day' end as at from p, morning m
    union all  -- Scout: each ZIP once a day
    select greatest(p_hold, coalesce(s.scanned_at + interval '20 hours', now()))
      from p, unnest(p.markets[1:10]) z left join public.scout_scans s on s.user_id = p_user and s.zip = z
    union all  -- leads this run can price: Detroit's, or any house already valued for someone
    select p_hold from p where exists (
      select 1 from public.leads l where l.user_id = p_user and l.priced_at is null and l.status in ('new', 'saved')
        and (coalesce(l.zip, '482') like '482%'
             or exists (select 1 from public.parcel_values v where v.parcel_id = l.parcel_id and v.priced_at > now() - interval '7 days')))
    union all  -- fitting leads not in Deals yet
    select case when p.mode is distinct from 'homebuyer' or a.n < 5 then p_hold else greatest(p_hold, a.first + interval '24 hours') end from p, adds a where exists (
      select 1 from public.leads l where l.user_id = p_user and l.fits_box is true and l.status in ('new', 'saved') and l.priced_at is not null and l.max_offer >= 0)
    union all  -- a text nobody has drafted an answer to
    select p_hold from p where exists (
      select 1 from public.sms_threads t where t.user_id = p_user and t.unread > 0 and not t.opted_out
        and (select m.direction from public.sms_messages m where m.thread_id = t.id and m.status <> 'cancelled' order by m.created_at desc limit 1) = 'in')
    union all  -- active deals: never priced, without their county sales for a day, or a week old
    select greatest(p_hold, min(case when d.priced_at is null then now() when d.answer is null then d.priced_at + interval '1 day' else d.priced_at + interval '7 days' end))
      from p join public.deals d on d.user_id = p_user
      where d.stage in ('lead', 'analyzing', 'offer_sent', 'under_contract', 'marketing', 'assigned', 'at_title')
      having count(*) > 0
  ) x;
$$;
