-- Every lead that fits the buy box becomes a deal (Elijah, Dec 28, 2026: "the deals section should be the biggest list").
-- 1. The queue no longer makes an investor or wholesaler wait a day after 5 added deals; homebuyers still get 5 a day.
--    Only the "fitting leads" line of account_next_due (0073) changes. Safe before or after the `agents` deploy.
-- 2. The same street address in two towns can be two deals: one deal per address and ZIP, not per address.
-- Undo: run account_next_due from 0073 again; the old index can come back only while no address repeats.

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
      select 1 from public.leads l where l.user_id = p_user and l.fits_box is true and l.status in ('new', 'saved') and l.priced_at is not null and l.max_offer > 0)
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

create unique index if not exists deals_user_address_zip on public.deals (user_id, address, coalesce(zip, ''));
drop index if exists public.deals_user_address;
