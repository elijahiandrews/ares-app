-- Desk Pro as sold (2026-12-07): priority agent runs and team seats.
--
-- Priority: Desk Pro, Custom and comped accounts are picked first on every tick and can run every 10 minutes
-- (every tick) instead of every 15; with nothing waiting they still check in every hour instead of every 3.
--
-- Seats: an account owner on a plan with more than one seat (Desk Pro 3, Custom 10; comped accounts 3)
-- invites teammates by email. A teammate signs in with that email and works inside the owner's desk:
-- same leads, deals, notes, follow-ups, contacts, conversations and calls, under row-level security.
-- public.my_desk() is the account a signed-in person works in: the owner they joined, otherwise themselves.
-- Every shared table's policies and its user_id default use my_desk(), so a teammate's new rows land in
-- the owner's desk. The owner's profile is readable by teammates; only the owner changes it (buy box,
-- markets, billing). If the owner's plan drops to one seat, teammates lose access until it's back.
-- Additive: for an account with no team, my_desk() = auth.uid(), so nothing changes.

-- ---------- seats and priority from the plan ----------
create or replace function public.desk_seats(p_owner uuid)
returns integer language sql stable security definer set search_path = public as $$
  select case
    when coalesce((select comped from public.profiles where id = p_owner), false) then 3
    else coalesce((select seats from public.plan_entitlements where plan = public.effective_plan(p_owner)), 1)
  end;
$$;

create or replace function public.desk_priority(p_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select comped from public.profiles where id = p_owner), false)
      or coalesce((select priority from public.plan_entitlements where plan = public.effective_plan(p_owner)), false);
$$;

-- ---------- team members ----------
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  email text not null,
  member_id uuid references auth.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'active')),
  invited_at timestamptz not null default now(),
  joined_at timestamptz,
  unique (owner_id, email)
);
create unique index if not exists team_members_one_desk on public.team_members (member_id) where member_id is not null;
create index if not exists team_members_email on public.team_members (lower(email)) where status = 'invited';
alter table public.team_members enable row level security;
drop policy if exists "team rows" on public.team_members;
create policy "team rows" on public.team_members for select
  using ((select auth.uid()) = owner_id or (select auth.uid()) = member_id);
revoke all on public.team_members from anon, authenticated;
grant select on public.team_members to authenticated;

-- The desk a person works in, for row-level security and column defaults.
create or replace function public.desk_owner_of(p_user uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select t.owner_id from public.team_members t
      where t.member_id = p_user and t.status = 'active' and public.desk_seats(t.owner_id) > 1
      limit 1),
    p_user);
$$;
create or replace function public.my_desk()
returns uuid language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null else public.desk_owner_of(auth.uid()) end;
$$;
revoke all on function public.desk_seats(uuid) from public, anon, authenticated;
revoke all on function public.desk_priority(uuid) from public, anon, authenticated;
revoke all on function public.desk_owner_of(uuid) from public, anon, authenticated;
grant execute on function public.desk_seats(uuid), public.desk_priority(uuid), public.desk_owner_of(uuid) to service_role;
revoke all on function public.my_desk() from public, anon;
grant execute on function public.my_desk() to authenticated, service_role;

-- What the signed-in person's team looks like: their role, the owner, seats and members.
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
    'owner_id', owner,
    'owner_email', (select email from auth.users where id = owner),
    'seats', public.desk_seats(owner),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'email', t.email, 'status', t.status,
                                                             'invited_at', t.invited_at, 'joined_at', t.joined_at)
                                          order by t.invited_at)
                         from public.team_members t where t.owner_id = owner), '[]'::jsonb)
  );
end;
$$;

-- Owner invites a teammate by email. Seats count the owner plus active and pending invites.
create or replace function public.invite_teammate(p_email text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  e text := lower(trim(coalesce(p_email, '')));
  seats integer;
  used integer;
begin
  if me is null then raise exception 'Sign in again.'; end if;
  if public.desk_owner_of(me) <> me then raise exception 'Only the account owner can invite teammates.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email doesn''t look right.'; end if;
  if e = lower((select email from auth.users where id = me)) then raise exception 'That''s your own email.'; end if;
  seats := public.desk_seats(me);
  if seats <= 1 then raise exception 'Your plan has one seat. Teammates come with Desk Pro (3 seats).'; end if;
  perform 1 from public.profiles where id = me for update; -- one invite at a time per desk
  if exists (select 1 from public.team_members where owner_id = me and lower(email) = e) then
    return public.my_team();
  end if;
  select count(*) into used from public.team_members where owner_id = me;
  if used >= seats - 1 then -- the owner holds one seat
    raise exception 'All % seats are in use. Remove a teammate first.', seats;
  end if;
  insert into public.team_members (owner_id, email) values (me, e);
  -- an invited teammate may create an account before public sign-up opens
  insert into public.signup_invites (email, note)
  select e, 'team invite' where not exists (select 1 from public.signup_invites where lower(email) = e);
  return public.my_team();
end;
$$;

-- Owner removes a teammate (or cancels an invite); a teammate can leave.
create or replace function public.remove_teammate(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in again.'; end if;
  delete from public.team_members where id = p_id and (owner_id = me or member_id = me);
  return public.my_team();
end;
$$;

-- On sign-in: join the desk that invited this email, if any (the oldest invite wins).
-- A person who already has their own working account (onboarded) can still join; their own data stays theirs.
create or replace function public.join_team()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  e text;
  inv public.team_members%rowtype;
begin
  if me is null then return null; end if;
  if exists (select 1 from public.team_members where member_id = me and status = 'active') then
    return public.my_team();
  end if;
  e := lower((select email from auth.users where id = me and email_confirmed_at is not null));
  if e is null then return public.my_team(); end if;
  select * into inv from public.team_members
   where lower(email) = e and status = 'invited' and owner_id <> me
   order by invited_at limit 1 for update skip locked;
  if found then
    update public.team_members set member_id = me, status = 'active', joined_at = now() where id = inv.id;
  end if;
  return public.my_team();
end;
$$;
revoke all on function public.my_team(), public.invite_teammate(text), public.remove_teammate(uuid), public.join_team() from public, anon;
grant execute on function public.my_team(), public.invite_teammate(text), public.remove_teammate(uuid), public.join_team() to authenticated;

-- ---------- shared tables: policies and defaults use my_desk() ----------
drop policy if exists "own leads" on public.leads;
create policy "own leads" on public.leads for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.leads alter column user_id set default public.my_desk();

drop policy if exists "own deals" on public.deals;
create policy "own deals" on public.deals for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.deals alter column user_id set default public.my_desk();

drop policy if exists "own deal events" on public.deal_events;
create policy "own deal events" on public.deal_events for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.deal_events alter column user_id set default public.my_desk();

drop policy if exists "own deal parties" on public.deal_parties;
create policy "own deal parties" on public.deal_parties for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.deal_parties alter column user_id set default public.my_desk();

drop policy if exists "own buyer contacts" on public.buyer_contacts;
create policy "own buyer contacts" on public.buyer_contacts for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.buyer_contacts alter column user_id set default public.my_desk();

drop policy if exists "own threads" on public.sms_threads;
create policy "own threads" on public.sms_threads for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.sms_threads alter column user_id set default public.my_desk();

drop policy if exists "own campaigns" on public.sms_campaigns;
create policy "own campaigns" on public.sms_campaigns for all
  using (user_id = (select public.my_desk())) with check (user_id = (select public.my_desk()));
alter table public.sms_campaigns alter column user_id set default public.my_desk();

drop policy if exists "own messages read" on public.sms_messages;
create policy "own messages read" on public.sms_messages for select
  using (user_id = (select public.my_desk()));
drop policy if exists "own messages write" on public.sms_messages;
create policy "own messages write" on public.sms_messages for insert
  with check (user_id = (select public.my_desk()) and status in ('draft', 'queued'));
drop policy if exists "own messages edit" on public.sms_messages;
create policy "own messages edit" on public.sms_messages for update
  using (user_id = (select public.my_desk()) and status in ('draft', 'queued'))
  with check (user_id = (select public.my_desk()) and status in ('draft', 'queued', 'cancelled'));
drop policy if exists "own messages delete" on public.sms_messages;
create policy "own messages delete" on public.sms_messages for delete
  using (user_id = (select public.my_desk()) and status = 'draft');
alter table public.sms_messages alter column user_id set default public.my_desk();

drop policy if exists "own calls read" on public.calls;
create policy "own calls read" on public.calls for select using (user_id = (select public.my_desk()));

drop policy if exists "read own commands" on public.agent_commands;
create policy "read own commands" on public.agent_commands for select to authenticated
  using (user_id = (select public.my_desk()));

-- teammates read the owner's profile (buy box, mode, markets); only the owner writes it ("own profile")
drop policy if exists "desk owner profile" on public.profiles;
create policy "desk owner profile" on public.profiles for select using (id = (select public.my_desk()));

-- buy box re-score stays the owner's (the owner saves the buy box)
-- "This week" counts the whole desk
create or replace function public.my_week()
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select public.my_desk() as uid),
  runs as (
    select r.summary from public.agent_runs r, me
    where r.user_id = me.uid and r.started_at > now() - interval '7 days'
  ),
  ev as (
    select e.* from public.deal_events e, me
    where e.user_id = me.uid and (e.created_at > now() - interval '7 days' or e.done_at > now() - interval '7 days')
  )
  select case when (select uid from me) is null then null else jsonb_build_object(
    'since', now() - interval '7 days',
    'found',    coalesce((select sum((summary->>'scout')::numeric) from runs where jsonb_typeof(summary->'scout') = 'number'), 0),
    'valued',   coalesce((select sum((summary->>'priced')::numeric) from runs where jsonb_typeof(summary->'priced') = 'number'), 0),
    'fit',      coalesce((select sum((summary->>'fits')::numeric) from runs where jsonb_typeof(summary->'fits') = 'number'), 0),
    'added',    coalesce((select sum((summary->>'added')::numeric) from runs where jsonb_typeof(summary->'added') = 'number'), 0),
    'drafts',   coalesce((select sum((summary->>'drafts')::numeric) from runs where jsonb_typeof(summary->'drafts') = 'number'), 0),
    'briefs',   coalesce((select sum((summary->>'brief')::numeric) from runs where jsonb_typeof(summary->'brief') = 'number'), 0),
    'calls',    (select count(*) from ev where kind = 'call' and created_at > now() - interval '7 days'),
    'texts',    (select count(*) from ev where kind = 'text' and created_at > now() - interval '7 days'),
    'done',     (select count(*) from ev where kind = 'followup' and done_at > now() - interval '7 days'),
    'approved', (select count(*) from ev where kind = 'offer' and created_at > now() - interval '7 days'
                   and (body like 'Max offer approved%' or body like 'Offer range approved%')),
    'advanced', (select count(distinct deal_id) from ev where kind = 'stage' and created_at > now() - interval '7 days'
                   and body like 'Moved to%' and body not in ('Moved to Lead', 'Moved to Analyzing'))
  ) end;
$$;

-- ---------- priority runs ----------
create or replace function public.agents_due(n integer)
returns table (id uuid)
language sql stable security definer set search_path = public as $$
  with detroit as (select (now() at time zone 'America/Detroit') as t),
  acct as (
    select p.*, public.desk_priority(p.id) as fast
    from public.profiles p
    where p.onboarded_at is not null
      and p.markets <> '{}'
      and public.has_agent_access(p.id)
  )
  select p.id
  from acct p, detroit
  where (p.agents_ran_at is null
         or p.agents_ran_at < now() - case when p.fast then interval '9 minutes' else interval '15 minutes' end)
    and (
      p.agents_ran_at is null
      or p.agents_ran_at < now() - case when p.fast then interval '1 hour' else interval '3 hours' end
      or p.scout_ran_at is null or p.scout_ran_at < now() - interval '20 hours'
      or (extract(hour from detroit.t) >= 6 and extract(hour from detroit.t) < 12
          and (p.brief_on is null or p.brief_on < detroit.t::date))
      or exists (select 1 from public.leads l where l.user_id = p.id and l.priced_at is null and l.status in ('new','saved'))
      or exists (select 1 from public.leads l where l.user_id = p.id and l.fits_box is true and l.status in ('new','saved') and l.priced_at is not null and l.max_offer > 0)
      or exists (select 1 from public.sms_threads t where t.user_id = p.id and t.unread > 0 and not t.opted_out)
      or exists (select 1 from public.deals d where d.user_id = p.id
                   and d.stage in ('lead','analyzing','offer_sent','under_contract','marketing','assigned','at_title')
                   and (d.priced_at is null or d.priced_at < now() - interval '7 days'
                        or (d.answer is null and d.priced_at < now() - interval '1 hour')))
    )
  order by p.fast desc, p.agents_ran_at asc nulls first
  limit greatest(1, least(n, 500));
$$;
revoke all on function public.agents_due(integer) from public, anon, authenticated;
grant execute on function public.agents_due(integer) to service_role;
