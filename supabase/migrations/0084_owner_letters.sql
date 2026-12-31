-- Letters to owners (Elijah, Dec 30, 2026: "open a new pr to fix the gaps"; the AI test user got most of its contracts from
-- letters and the app had none). The app writes them, the user prints and mails them; nothing here sends or buys anything.
-- Additive: three columns on leads and four functions. Safe to apply before the app that uses it.
alter table public.leads
  add column if not exists mailed_at timestamptz,
  add column if not exists letters smallint not null default 0,
  add column if not exists no_mail boolean not null default false;
comment on column public.leads.no_mail is 'The owner asked not to be written to. Never cleared by the app.';

-- Owners due a letter, best house first: fits the buy box, off-market, an address the post office can use, not written to in
-- 30 days, at most 3 letters, and no deal there that has moved past a first look or been stopped. p_owners is a number of
-- OWNERS: every house of an owner who is picked comes along, so one letter covers them. Runs as the caller (row-level security).
create or replace function public.letters_due(p_owners int default 25)
returns jsonb language sql stable security invoker set search_path = public as $$
  with stopped as materialized (
    select distinct deal_id from deal_events where user_id = (select my_desk()) and body like 'Seller email sequence stopped%'
  ), done as materialized (
    -- worked out once: desks have thousands of deals, and checking each lead against them one by one took minutes
    select upper(d.address) as address, d.zip from deals d
    where d.user_id = (select my_desk()) and d.stage not in ('lead', 'analyzing')
    union all
    select upper(d.address), d.zip from stopped join deals d on d.id = stopped.deal_id
  ), due as (
    select l.id, l.address, l.zip, l.owner, l.owner_mailing, l.signals, l.max_offer, l.letters,
           upper(coalesce(l.owner, '') || '|' || l.owner_mailing) as who
    from leads l
    where l.user_id = (select my_desk()) and l.fits_box and l.market = 'off' and l.status <> 'dismissed' and not l.no_mail
      and l.letters < 3 and (l.mailed_at is null or l.mailed_at < now() - interval '30 days')
      and l.owner_mailing ~ '^\s*(\d|[Pp]\.? ?[Oo]\.? ?[Bb][Oo][Xx]).*,.*[A-Za-z]{2}[, ]+\d{5}(-?\d{4})?\s*$'
      and not exists (select 1 from done where done.address = upper(l.address) and (done.zip is null or l.zip is null or done.zip = l.zip))
  ), owners as (
    select who, min(letters) as n, max(max_offer) as best from due group by who
  ), picked as (
    select * from owners order by n, best desc nulls last, who limit least(greatest(coalesce(p_owners, 25), 0), 100)
  )
  select jsonb_build_object(
    'owners', (select count(*) from owners),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', due.id, 'address', due.address, 'zip', due.zip, 'owner', due.owner,
               'owner_mailing', due.owner_mailing, 'signals', due.signals) order by picked.n, picked.best desc nulls last, picked.who, due.address)
             from due join picked using (who)), '[]'::jsonb));
$$;

-- The user says the letters went in the mail. Counted once a day at most, so a second tap changes nothing.
create or replace function public.letters_mailed(p_ids uuid[])
returns int language plpgsql volatile security invoker set search_path = public as $$
declare n int; begin
  with sent as (
    update leads set mailed_at = now(), letters = letters + 1
    where id = any(p_ids[1:1000]) and user_id = (select my_desk()) and not no_mail and (mailed_at is null or mailed_at < now() - interval '1 day')
    returning user_id, address, zip, letters
  ), noted as (
    insert into deal_events (user_id, deal_id, agent, kind, body)
    select s.user_id, d.id, 'envoy', 'note', 'Letter ' || s.letters || ' mailed to the owner'
    from sent s join deals d on d.user_id = s.user_id and upper(d.address) = upper(s.address) and (d.zip is null or s.zip is null or d.zip = s.zip) and d.stage <> 'dead'
    returning 1
  )
  select count(*) into n from sent;
  return n;
end; $$;

-- The owner of this house asked not to be written to: every house of theirs on this desk comes off the list.
create or replace function public.stop_letters(p_address text)
returns int language plpgsql volatile security invoker set search_path = public as $$
declare n int; begin
  update leads l set no_mail = true
  from leads h
  where h.user_id = (select my_desk()) and upper(h.address) = upper(p_address) and l.user_id = h.user_id and not l.no_mail
    and (l.id = h.id or (l.owner is not distinct from h.owner and l.owner_mailing is not null and upper(l.owner_mailing) = upper(h.owner_mailing)));
  get diagnostics n = row_count;
  return n;
end; $$;

-- Scout reads the owner again on every scan. A saved lead used to keep the first answer for good, and Detroit's had no ZIP.
create or replace function public.refresh_lead_owners(p_user uuid, p_rows jsonb)
returns int language plpgsql volatile security definer set search_path = public as $$
declare n int; begin
  update leads l set owner = r.owner, owner_mailing = r.owner_mailing,
    -- a new owner hasn't had a letter yet. "Don't write to me" stays: a respelled name must never clear it
    letters = case when l.owner is distinct from r.owner then 0 else l.letters end,
    mailed_at = case when l.owner is distinct from r.owner then null else l.mailed_at end
  from jsonb_to_recordset(p_rows) as r(parcel_id text, owner text, owner_mailing text)
  where l.user_id = p_user and l.parcel_id = r.parcel_id and r.owner_mailing is not null
    and (l.owner, l.owner_mailing) is distinct from (r.owner, r.owner_mailing);
  get diagnostics n = row_count;
  return n;
end; $$;

revoke all on function public.letters_due(int), public.letters_mailed(uuid[]), public.stop_letters(text), public.refresh_lead_owners(uuid, jsonb) from public, anon;
revoke all on function public.refresh_lead_owners(uuid, jsonb) from authenticated;
grant execute on function public.letters_due(int), public.letters_mailed(uuid[]), public.stop_letters(text) to authenticated;
grant execute on function public.refresh_lead_owners(uuid, jsonb) to service_role;
