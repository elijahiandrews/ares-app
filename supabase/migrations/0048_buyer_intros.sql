-- Buyer intros, Phase 2a (Buyer Engine Spec §5-6; Acq.Desk Pro, Wholesaler mode; Elijah 2026-12-16: "build all of that").
-- Builds on 0046 (desk_can_write) and 0047 (my_desk_plan).
--
-- When a deal is under contract, the app ranks the buyers on the desk's own list who have an email, drafts one short
-- personal intro each (engine intros.ts), and the user approves the batch. approve_intros() is the approval record:
-- nothing can be sent without a row it created. Phase 2a sends from the user's own mail app, one tap per email
-- (mark_intro_sent); Phase 2b (connected Gmail) will send the same rows. Replies are pasted in and sorted
-- (record_intro_reply): STOP marks the buyer do-not-contact on every channel; "text me" is saved as their text opt-in
-- with the reply as the proof.
--
-- CAN-SPAM: every intro carries the sender's name and physical address (profiles.sender_name / sender_address, set by
-- the owner) and a stop link (acqdesk.app/stop?u=<token>, unsubscribe_buyer(token), no sign-in needed).

alter table public.plan_entitlements add column if not exists buyer_intros boolean not null default false;
update public.plan_entitlements set buyer_intros = true where plan in ('desk_pro', 'custom');

alter table public.profiles add column if not exists sender_name text;
alter table public.profiles add column if not exists sender_address text;

-- which county-deed buyer a contact came from (Find buyers → ADD TO MY BUYERS), and their stop token
alter table public.buyer_contacts add column if not exists market text;
alter table public.buyer_contacts add column if not exists market_key text;
alter table public.buyer_contacts add column if not exists unsub_token uuid not null default gen_random_uuid();
alter table public.buyer_contacts add column if not exists opt_in_text_at timestamptz;
alter table public.buyer_contacts add column if not exists opt_in_evidence text;
create unique index if not exists buyer_contacts_unsub on public.buyer_contacts (unsub_token);

insert into public.app_config (key, value) values ('intros_daily', '100') on conflict (key) do nothing;

create table if not exists public.buyer_intros (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  deal_id uuid not null references public.deals(id) on delete cascade,
  contact_id uuid references public.buyer_contacts(id) on delete set null,
  email text not null,
  name text not null,
  subject text not null,
  body text not null,
  status text not null default 'approved' check (status in ('approved', 'sent', 'replied', 'cancelled')),
  via text not null default 'mail_app' check (via in ('mail_app', 'gmail')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  sent_at timestamptz,
  reply text,
  reply_kind text check (reply_kind in ('stop', 'text_me', 'interested', 'send_me_deals', 'change_buy_box', 'not_interested', 'unclear')),
  replied_at timestamptz
);
create index if not exists buyer_intros_deal on public.buyer_intros (deal_id, approved_at desc);
create index if not exists buyer_intros_desk_day on public.buyer_intros (user_id, approved_at desc);
alter table public.buyer_intros enable row level security;
revoke all on public.buyer_intros from anon, authenticated;
grant select on public.buyer_intros to authenticated;
drop policy if exists "desk reads its intros" on public.buyer_intros;
create policy "desk reads its intros" on public.buyer_intros for select to authenticated using (user_id = (select public.my_desk()));

-- Approve a batch. p_items = [{contact_id, subject, body}] (drafted in the app by engine introDraft). Checks: signed in,
-- not a viewer, the desk's plan has intros, Wholesaler mode, the deal is the desk's and under contract or later, the
-- sender's name and address are set, each contact is the desk's, has an email and isn't do-not-contact, the body carries
-- the sender's address and a stop line, and the daily cap. Returns the approved rows' ids.
create or replace function public.approve_intros(p_deal uuid, p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  desk uuid;
  p record;
  d record;
  cap integer;
  today integer;
  n integer;
  ids jsonb;
begin
  if me is null then raise exception 'Sign in again.'; end if;
  if not public.desk_can_write() then raise exception 'Viewers can''t send intros. Ask the owner to make you Acquisitions.'; end if;
  desk := public.my_desk();
  if not (coalesce((select comped from public.profiles where id = desk), false)
          or coalesce((select buyer_intros from public.plan_entitlements where plan = public.effective_plan(desk)), false)) then
    raise exception 'Buyer intros come with Acq.Desk Pro.' using errcode = '42501';
  end if;
  select mode, sender_name, sender_address into p from public.profiles where id = desk;
  if coalesce(p.mode, '') <> 'wholesaler' then raise exception 'Buyer intros are for Wholesaler mode.'; end if;
  if coalesce(trim(p.sender_name), '') = '' or coalesce(trim(p.sender_address), '') = '' then
    raise exception 'Add your name and mailing address for intros first (the law requires them in every email).';
  end if;
  select id, user_id, stage into d from public.deals where id = p_deal;
  if d.id is null or d.user_id <> desk then raise exception 'not your deal' using errcode = '42501'; end if;
  if d.stage not in ('under_contract', 'marketing', 'assigned') then
    raise exception 'Intros go out only for deals under contract.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Pick at least one buyer.'; end if;
  n := jsonb_array_length(p_items);
  if n > 25 then raise exception 'Send up to 25 intros at a time.'; end if;
  cap := coalesce((select value::int from public.app_config where key = 'intros_daily'), 100);
  perform 1 from public.profiles where id = desk for update; -- one batch at a time per desk
  select count(*) into today from public.buyer_intros where user_id = desk and approved_at > now() - interval '24 hours' and status <> 'cancelled';
  if today + n > cap then raise exception 'That''s over % intros in 24 hours. % left today.', cap, greatest(0, cap - today); end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where position(trim(p.sender_address) in coalesce(i->>'body', '')) = 0
       or coalesce(i->>'body', '') !~* 'reply stop'
       or length(coalesce(i->>'subject', '')) not between 5 and 200
       or length(coalesce(i->>'body', '')) not between 40 and 5000
  ) then
    raise exception 'Each intro needs a subject, your mailing address and the STOP line. Redraft and try again.';
  end if;
  with ins as (
    insert into public.buyer_intros (user_id, deal_id, contact_id, email, name, subject, body, approved_by)
    select desk, d.id, c.id, c.email, c.name, i->>'subject', i->>'body', me
    from jsonb_array_elements(p_items) i
    join public.buyer_contacts c on c.id = (i->>'contact_id')::uuid
    where c.user_id = desk and coalesce(trim(c.email), '') <> '' and not c.do_not_contact
      -- one intro per buyer per deal
      and not exists (select 1 from public.buyer_intros x where x.deal_id = d.id and x.contact_id = c.id and x.status <> 'cancelled')
    returning id
  )
  select coalesce(jsonb_agg(id), '[]'::jsonb) into ids from ins;
  if jsonb_array_length(ids) > 0 then
    insert into public.deal_events (user_id, deal_id, agent, kind, body)
    values (desk, d.id, 'envoy', 'note', 'Approved ' || jsonb_array_length(ids) || ' buyer intro' || case when jsonb_array_length(ids) = 1 then '' else 's' end || ' to send');
  end if;
  return jsonb_build_object('approved', ids, 'skipped', n - jsonb_array_length(ids));
end;
$$;

-- The user sent it from their mail app (Phase 2a). Only an approved row of the desk.
create or replace function public.mark_intro_sent(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public as $$
declare r record;
begin
  if not public.desk_can_write() then raise exception 'Viewers can''t send intros.'; end if;
  select * into r from public.buyer_intros where id = p_id and user_id = public.my_desk();
  if r.id is null then raise exception 'not your intro' using errcode = '42501'; end if;
  if r.status <> 'approved' then return; end if;
  if r.contact_id is not null and exists (select 1 from public.buyer_contacts where id = r.contact_id and do_not_contact) then
    update public.buyer_intros set status = 'cancelled' where id = p_id;
    raise exception 'That buyer asked not to be contacted, so this intro was cancelled.';
  end if;
  update public.buyer_intros set status = 'sent', sent_at = now() where id = p_id;
  update public.buyer_contacts set last_contacted_at = now() where id = r.contact_id;
end;
$$;

-- A reply the user pasted in, already sorted by the app (engine buyerReplyKind). Applies what it means.
create or replace function public.record_intro_reply(p_id uuid, p_text text, p_kind text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare r record;
begin
  if not public.desk_can_write() then raise exception 'Viewers can''t change the desk.'; end if;
  if p_kind not in ('stop', 'text_me', 'interested', 'send_me_deals', 'change_buy_box', 'not_interested', 'unclear') then raise exception 'Unknown reply type.'; end if;
  select * into r from public.buyer_intros where id = p_id and user_id = public.my_desk();
  if r.id is null then raise exception 'not your intro' using errcode = '42501'; end if;
  update public.buyer_intros set status = 'replied', reply = left(p_text, 4000), reply_kind = p_kind, replied_at = now(),
    sent_at = coalesce(sent_at, now()) where id = p_id;
  if p_kind = 'stop' then
    update public.buyer_contacts set do_not_contact = true where id = r.contact_id;
    update public.buyer_intros set status = 'cancelled' where contact_id = r.contact_id and status = 'approved';
  elsif p_kind = 'text_me' then
    update public.buyer_contacts set opted_in = true, opt_in_text_at = now(),
      opt_in_evidence = 'Replied to an intro on ' || to_char(now(), 'Mon DD, YYYY') || ': ' || left(p_text, 300)
    where id = r.contact_id;
  end if;
  insert into public.deal_events (user_id, deal_id, agent, kind, body)
  values (r.user_id, r.deal_id, 'logger', 'note', r.name || ' replied to the intro (' || replace(p_kind, '_', ' ') || ')');
end;
$$;

-- The stop link in every intro (acqdesk.app/stop?u=<token>). Anyone with the token; marks that contact do-not-contact.
create or replace function public.unsubscribe_buyer(p_token uuid)
returns boolean language plpgsql volatile security definer set search_path = public as $$
declare c uuid;
begin
  update public.buyer_contacts set do_not_contact = true where unsub_token = p_token returning id into c;
  if c is null then return false; end if;
  update public.buyer_intros set status = 'cancelled' where contact_id = c and status = 'approved';
  return true;
end;
$$;

revoke all on function public.approve_intros(uuid, jsonb), public.mark_intro_sent(uuid), public.record_intro_reply(uuid, text, text), public.unsubscribe_buyer(uuid) from public;
grant execute on function public.approve_intros(uuid, jsonb), public.mark_intro_sent(uuid), public.record_intro_reply(uuid, text, text) to authenticated;
grant execute on function public.unsubscribe_buyer(uuid) to anon, authenticated;

-- The desk's plan now says whether intros are on.
create or replace function public.my_desk_plan()
returns jsonb language sql stable security definer set search_path = public as $$
  with d as (select public.my_desk() as id)
  select case when (select id from d) is null then null else jsonb_build_object(
    'plan', public.effective_plan((select id from d)),
    'comped', coalesce((select comped from public.profiles where id = (select id from d)), false),
    'csv_export', coalesce((select comped from public.profiles where id = (select id from d)), false)
                  or coalesce((select csv_export from public.plan_entitlements where plan = public.effective_plan((select id from d))), false),
    'bulk_rows', public.desk_bulk_rows((select id from d)),
    'buyer_intros', coalesce((select comped from public.profiles where id = (select id from d)), false)
                  or coalesce((select buyer_intros from public.plan_entitlements where plan = public.effective_plan((select id from d))), false),
    'seats', public.desk_seats((select id from d)),
    'role', public.desk_role_of(auth.uid())
  ) end;
$$;
