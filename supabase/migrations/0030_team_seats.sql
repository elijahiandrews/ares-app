-- Desk Pro, part 2: seats (Dec 6). A Desk Pro account (3 seats) can add 2 teammates by email. A teammate
-- signs in with their own login and works inside the owner's account: same leads, deals, texts and agents.
-- How: every user table is scoped to workspace_id(), which is the owner's id for a teammate and the
-- user's own id for everyone else. Column defaults use it too, so rows a teammate creates land in the
-- owner's account without app changes. Billing stays with the owner. Safe to re-run.

create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  email text not null check (email = lower(trim(email)) and email like '%@%'),
  added_at timestamptz not null default now(),
  unique (owner_id, email)
);
create index if not exists team_members_email_idx on public.team_members (email);
alter table public.team_members enable row level security;
revoke all on public.team_members from anon, authenticated;
grant select on public.team_members to authenticated;
drop policy if exists "team rows for owner and member" on public.team_members;
create policy "team rows for owner and member" on public.team_members for select to authenticated
  using (owner_id = (select auth.uid()) or email = lower((select auth.jwt() ->> 'email')));

-- The account this user works in. A teammate's seat counts only while the owner's plan has room for it
-- (the owner is seat 1; teammates fill the rest in the order they were added). The teammate's email has
-- to be confirmed.
create or replace function public.workspace_of(p_user uuid)
returns uuid
language sql stable security definer set search_path = public, auth as $$
  select coalesce((
    select tm.owner_id
      from public.team_members tm
      join auth.users u on u.id = p_user and lower(u.email) = tm.email and u.email_confirmed_at is not null
     where tm.owner_id <> p_user
       and coalesce((select e.seats from public.plan_entitlements e where e.plan = public.effective_plan(tm.owner_id)), 1)
           > (select count(*) from public.team_members t2 where t2.owner_id = tm.owner_id and t2.added_at <= tm.added_at)
     order by tm.added_at
     limit 1
  ), p_user);
$$;
revoke all on function public.workspace_of(uuid) from public, anon, authenticated;
grant execute on function public.workspace_of(uuid) to service_role;

create or replace function public.workspace_id()
returns uuid
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null else public.workspace_of(auth.uid()) end;
$$;
revoke all on function public.workspace_id() from public, anon;
grant execute on function public.workspace_id() to authenticated;

-- New rows land in the workspace.
alter table public.buyer_contacts alter column user_id set default public.workspace_id();
alter table public.deal_events   alter column user_id set default public.workspace_id();
alter table public.deal_parties  alter column user_id set default public.workspace_id();
alter table public.deals         alter column user_id set default public.workspace_id();
alter table public.devices       alter column user_id set default public.workspace_id();
alter table public.leads         alter column user_id set default public.workspace_id();
alter table public.outbox        alter column user_id set default public.workspace_id();
alter table public.sms_campaigns alter column user_id set default public.workspace_id();
alter table public.sms_messages  alter column user_id set default public.workspace_id();
alter table public.sms_threads   alter column user_id set default public.workspace_id();

-- Row-level security: the same rules as before, keyed on the workspace instead of the login.
drop policy if exists "own buyer contacts" on public.buyer_contacts;
create policy "own buyer contacts" on public.buyer_contacts for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own calls" on public.calls;
create policy "own calls" on public.calls for select using (user_id = (select public.workspace_id()));
drop policy if exists "own deal events" on public.deal_events;
create policy "own deal events" on public.deal_events for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own deal parties" on public.deal_parties;
create policy "own deal parties" on public.deal_parties for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own deals" on public.deals;
create policy "own deals" on public.deals for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own devices" on public.devices;
create policy "own devices" on public.devices for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own leads" on public.leads;
create policy "own leads" on public.leads for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own outbox" on public.outbox;
create policy "own outbox" on public.outbox for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own searches" on public.searches;
create policy "own searches" on public.searches for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own campaigns" on public.sms_campaigns;
create policy "own campaigns" on public.sms_campaigns for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own threads" on public.sms_threads;
create policy "own threads" on public.sms_threads for all using (user_id = (select public.workspace_id())) with check (user_id = (select public.workspace_id()));
drop policy if exists "own messages delete" on public.sms_messages;
create policy "own messages delete" on public.sms_messages for delete using (user_id = (select public.workspace_id()) and status = 'draft');
drop policy if exists "own messages edit" on public.sms_messages;
create policy "own messages edit" on public.sms_messages for update
  using (user_id = (select public.workspace_id()) and status in ('draft', 'queued'))
  with check (user_id = (select public.workspace_id()) and status in ('draft', 'queued', 'cancelled'));
drop policy if exists "own messages read" on public.sms_messages;
create policy "own messages read" on public.sms_messages for select using (user_id = (select public.workspace_id()));
drop policy if exists "own messages write" on public.sms_messages;
create policy "own messages write" on public.sms_messages for insert with check (user_id = (select public.workspace_id()) and status in ('draft', 'queued'));
drop policy if exists "own usage" on public.usage_daily;
create policy "own usage" on public.usage_daily for select using (user_id = (select public.workspace_id()));
drop policy if exists "own audit log" on public.audit_log;
create policy "own audit log" on public.audit_log for select using (user_id = (select public.workspace_id()));
drop policy if exists "write own audit log" on public.audit_log;
create policy "write own audit log" on public.audit_log for insert with check (user_id = (select public.workspace_id()) and approved_by_user = true);

-- Profiles: everyone keeps their own row; a teammate can also read and edit the owner's settings
-- (buy box, markets). comped stays protected by the keep_comped trigger.
drop policy if exists "team workspace profile read" on public.profiles;
create policy "team workspace profile read" on public.profiles for select using (id = (select public.workspace_id()));
drop policy if exists "team workspace profile edit" on public.profiles;
create policy "team workspace profile edit" on public.profiles for update using (id = (select public.workspace_id())) with check (id = (select public.workspace_id()));

-- Deal photos and contracts live under <account id>/...
drop policy if exists "own deal files delete" on storage.objects;
create policy "own deal files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select public.workspace_id())::text);
drop policy if exists "own deal files read" on storage.objects;
create policy "own deal files read" on storage.objects for select to authenticated
  using (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select public.workspace_id())::text);
drop policy if exists "own deal files write" on storage.objects;
create policy "own deal files write" on storage.objects for insert to authenticated
  with check (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select public.workspace_id())::text);

-- The Team card in Settings.
create or replace function public.my_team()
returns jsonb
language sql stable security definer set search_path = public, auth as $$
  with me as (select auth.uid() as uid, public.workspace_id() as ws),
  owner as (select p.id, p.full_name, (select u.email from auth.users u where u.id = p.id) as email from public.profiles p, me where p.id = me.ws),
  seats as (select coalesce((select e.seats from public.plan_entitlements e where e.plan = public.effective_plan((select ws from me))), 1) as n)
  select jsonb_build_object(
    'is_owner', (select uid = ws from me),
    'owner_name', (select full_name from owner),
    'owner_email', (select email from owner),
    'seats', (select n from seats),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'email', tm.email,
        'added_at', tm.added_at,
        'active', (select count(*) from public.team_members t2 where t2.owner_id = tm.owner_id and t2.added_at <= tm.added_at) < (select n from seats),
        'joined', exists (select 1 from auth.users u where lower(u.email) = tm.email and u.email_confirmed_at is not null)
      ) order by tm.added_at)
      from public.team_members tm where tm.owner_id = (select ws from me)), '[]'::jsonb)
  );
$$;
revoke all on function public.my_team() from public, anon;
grant execute on function public.my_team() to authenticated;

-- The owner adds a teammate by email (up to the plan's seats). The email is also invited, so it can
-- create an account before public signup opens.
create or replace function public.add_teammate(p_email text)
returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  me uuid := auth.uid();
  e text := lower(trim(p_email));
  n integer := coalesce((select seats from public.plan_entitlements where plan = public.effective_plan(me)), 1);
begin
  if me is null then return jsonb_build_object('error', 'Sign in again.'); end if;
  if public.workspace_of(me) <> me then return jsonb_build_object('error', 'Only the account owner can add teammates.'); end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('error', 'Enter a valid email.'); end if;
  if e = lower((select email from auth.users where id = me)) then return jsonb_build_object('error', 'That''s your own email.'); end if;
  if n <= 1 then return jsonb_build_object('error', 'Seats come with Desk Pro.', 'code', 'plan'); end if;
  if (select count(*) from public.team_members where owner_id = me) >= n - 1 then
    return jsonb_build_object('error', format('Your plan has %s seats, and they''re all in use.', n));
  end if;
  if exists (select 1 from public.team_members where email = e and owner_id <> me) then
    return jsonb_build_object('error', 'That person is already on another Acq. Desk team.');
  end if;
  insert into public.team_members (owner_id, email) values (me, e) on conflict (owner_id, email) do nothing;
  insert into public.signup_invites (email, note) values (e, 'teammate') on conflict do nothing;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.add_teammate(text) from public, anon;
grant execute on function public.add_teammate(text) to authenticated;

-- The owner removes a teammate, or a teammate leaves.
create or replace function public.remove_teammate(p_email text)
returns jsonb
language sql security definer set search_path = public, auth as $$
  with gone as (
    delete from public.team_members
     where email = lower(trim(p_email))
       and (owner_id = auth.uid() or email = lower((select email from auth.users where id = auth.uid())))
    returning 1
  )
  select jsonb_build_object('ok', exists (select 1 from gone));
$$;
revoke all on function public.remove_teammate(text) from public, anon;
grant execute on function public.remove_teammate(text) to authenticated;
