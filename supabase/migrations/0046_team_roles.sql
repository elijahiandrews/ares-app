-- Acq.Desk Pro teams, part 2 (Elijah, 2026-12-16: "build all of that": more seats, teammates with their own logins and roles).
--
-- Seats: Acq.Desk Pro goes from 3 seats to 5 (the owner plus 4 teammates); comped accounts match it.
--
-- Roles: every teammate has a role the owner sets.
--   acquisitions (the default, and what every teammate was before this migration): works the desk like today:
--     leads, deals, notes, follow-ups, contacts, conversations, approvals.
--   viewer: sees everything on the desk and changes nothing (a partner, a lender, an assistant in training).
--   The owner keeps the buy box, settings, billing, calls from the desk's number and the team itself.
-- Viewers are held back by restrictive row-level policies (insert / update / delete) on every shared table, by
-- record_outcome, by the deal-files bucket, and in the Edge Functions (deskIdFrom returns the role).
--
-- Deal files: uploads now go to the desk's folder (the owner's id), so the owner and every teammate see the same
-- contracts and photos. Files already saved under a teammate's own id stay readable by that teammate.
--
-- Additive and safe to re-run. For an account with no team nothing changes: desk_can_write() is true.

-- ---------- seats ----------
update public.plan_entitlements set seats = 5 where plan = 'desk_pro' and seats < 5;

create or replace function public.desk_seats(p_owner uuid)
returns integer language sql stable security definer set search_path = public as $$
  select case
    when coalesce((select comped from public.profiles where id = p_owner), false) then 5
    else coalesce((select seats from public.plan_entitlements where plan = public.effective_plan(p_owner)), 1)
  end;
$$;

-- ---------- roles ----------
alter table public.team_members add column if not exists role text not null default 'acquisitions';
do $$ begin
  alter table public.team_members add constraint team_members_role check (role in ('acquisitions', 'viewer'));
exception when duplicate_object then null; end $$;

-- The role of a signed-in person on the desk they work in: owner, acquisitions or viewer.
create or replace function public.desk_role_of(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select t.role from public.team_members t
      where t.member_id = p_user and t.status = 'active' and public.desk_seats(t.owner_id) > 1
      limit 1),
    'owner');
$$;

-- True unless the signed-in person is a viewer on someone's desk.
create or replace function public.desk_can_write()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is null or public.desk_role_of(auth.uid()) <> 'viewer';
$$;

revoke all on function public.desk_role_of(uuid) from public, anon, authenticated;
grant execute on function public.desk_role_of(uuid) to service_role;
revoke all on function public.desk_can_write() from public, anon;
grant execute on function public.desk_can_write() to authenticated, service_role;

-- my_team() now carries each member's role and the caller's own role.
create or replace function public.my_team()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  owner uuid;
begin
  if me is null then return null; end if;
  owner := public.desk_owner_of(me);
  return jsonb_build_object(
    'role', case when owner = me then 'owner' else 'member' end,
    'my_role', public.desk_role_of(me),
    'owner_id', owner,
    'owner_email', (select email from auth.users where id = owner),
    'seats', public.desk_seats(owner),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'email', t.email, 'status', t.status, 'role', t.role,
                                                             'invited_at', t.invited_at, 'joined_at', t.joined_at)
                                          order by t.invited_at)
                         from public.team_members t where t.owner_id = owner), '[]'::jsonb)
  );
end;
$$;

-- Owner invites a teammate by email with a role. Seats count the owner plus active and pending invites.
drop function if exists public.invite_teammate(text);
create or replace function public.invite_teammate(p_email text, p_role text default 'acquisitions')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  e text := lower(trim(coalesce(p_email, '')));
  r text := coalesce(nullif(trim(p_role), ''), 'acquisitions');
  seats integer;
  used integer;
begin
  if me is null then raise exception 'Sign in again.'; end if;
  if public.desk_owner_of(me) <> me then raise exception 'Only the account owner can invite teammates.'; end if;
  if r not in ('acquisitions', 'viewer') then raise exception 'Pick a role: Acquisitions or Viewer.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email doesn''t look right.'; end if;
  if e = lower((select email from auth.users where id = me)) then raise exception 'That''s your own email.'; end if;
  seats := public.desk_seats(me);
  if seats <= 1 then raise exception 'Your plan has one seat. Teammates come with Acq.Desk Pro (5 seats).'; end if;
  perform 1 from public.profiles where id = me for update; -- one invite at a time per desk
  if exists (select 1 from public.team_members where owner_id = me and lower(email) = e) then
    update public.team_members set role = r where owner_id = me and lower(email) = e;
    return public.my_team();
  end if;
  select count(*) into used from public.team_members where owner_id = me;
  if used >= seats - 1 then -- the owner holds one seat
    raise exception 'All % seats are in use. Remove a teammate first.', seats;
  end if;
  insert into public.team_members (owner_id, email, role) values (me, e, r);
  -- an invited teammate may create an account before public sign-up opens
  insert into public.signup_invites (email, note)
  select e, 'team invite' where not exists (select 1 from public.signup_invites where lower(email) = e);
  return public.my_team();
end;
$$;

-- Owner changes a teammate's role.
create or replace function public.set_teammate_role(p_id uuid, p_role text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in again.'; end if;
  if p_role not in ('acquisitions', 'viewer') then raise exception 'Pick a role: Acquisitions or Viewer.'; end if;
  update public.team_members set role = p_role where id = p_id and owner_id = me;
  if not found then raise exception 'Only the account owner changes roles.'; end if;
  return public.my_team();
end;
$$;

revoke all on function public.my_team(), public.invite_teammate(text, text), public.set_teammate_role(uuid, text) from public, anon;
grant execute on function public.my_team(), public.invite_teammate(text, text), public.set_teammate_role(uuid, text) to authenticated;

-- ---------- viewers change nothing: restrictive policies on every shared table ----------
do $$
declare t text;
begin
  foreach t in array array['leads', 'deals', 'deal_events', 'deal_parties', 'buyer_contacts',
                           'sms_threads', 'sms_campaigns', 'sms_messages', 'account_memory', 'account_calibration'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists "viewers read only (insert)" on public.%I', t);
    execute format('create policy "viewers read only (insert)" on public.%I as restrictive for insert to authenticated with check ((select public.desk_can_write()))', t);
    execute format('drop policy if exists "viewers read only (update)" on public.%I', t);
    execute format('create policy "viewers read only (update)" on public.%I as restrictive for update to authenticated using ((select public.desk_can_write()))', t);
    execute format('drop policy if exists "viewers read only (delete)" on public.%I', t);
    execute format('create policy "viewers read only (delete)" on public.%I as restrictive for delete to authenticated using ((select public.desk_can_write()))', t);
  end loop;
end $$;

-- record_outcome writes as the definer, so it checks the role itself (same body as 0045 plus that check).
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
  if not public.desk_can_write() then
    raise exception 'Viewers can''t change the desk.' using errcode = '42501';
  end if;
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

  if coalesce(p_rehab, 0) > 0 and coalesce(d.rehab, 0) > 0 then
    insert into public.account_calibration (user_id, deal_id, metric, estimate, actual, closed_at)
    values (d.user_id, d.id, 'rehab', d.rehab, p_rehab, p_closed)
    on conflict (user_id, deal_id, metric) do update set estimate = excluded.estimate, actual = excluded.actual, closed_at = excluded.closed_at;
    n := n + 1;
  end if;

  if coalesce(p_resale, 0) > 0 and coalesce(d.arv_low, 0) > 0 then
    insert into public.account_calibration (user_id, deal_id, metric, estimate, actual, closed_at)
    values (d.user_id, d.id, 'arv', d.arv_low, p_resale, p_closed)
    on conflict (user_id, deal_id, metric) do update set estimate = excluded.estimate, actual = excluded.actual, closed_at = excluded.closed_at;
    n := n + 1;
  end if;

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

-- ---------- deal files: one folder per desk ----------
do $$ begin
  execute 'drop policy if exists "own deal files read" on storage.objects';
  execute $p$create policy "own deal files read" on storage.objects for select to authenticated
    using (bucket_id = 'deal-files' and (storage.foldername(name))[1] in ((select public.my_desk())::text, (select auth.uid())::text))$p$;
  execute 'drop policy if exists "own deal files write" on storage.objects';
  execute $p$create policy "own deal files write" on storage.objects for insert to authenticated
    with check (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select public.my_desk())::text and (select public.desk_can_write()))$p$;
  execute 'drop policy if exists "own deal files delete" on storage.objects';
  execute $p$create policy "own deal files delete" on storage.objects for delete to authenticated
    using (bucket_id = 'deal-files' and (storage.foldername(name))[1] in ((select public.my_desk())::text, (select auth.uid())::text) and (select public.desk_can_write()))$p$;
end $$;
