-- Should-fix pass (Dec 2026). Not applied to production by this repo.
-- Search path on keep_comped, default grants, RLS auth.uid() once per query,
-- a cap on auto-added Lead deals and reach-the-owner tasks, waitlist attribution, rate limit, contact form.
-- Every statement below is allowed inside a transaction, so the migration runner applies this file in one transaction.
-- Re-running it is safe: policies and triggers are replaced, columns and tables use IF NOT EXISTS,
-- and the lead-cap archive only touches rows that are still over the cap.

-- 1. keep_comped must not follow a caller-controlled search_path.
create or replace function public.keep_comped()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then new.comped := false; else new.comped := old.comped; end if;
  end if;
  return new;
end;
$$;

-- 2. pg_net stays in public.
--    ALTER EXTENSION pg_net SET SCHEMA raises 0A000
--    ("extension pg_net does not support SET SCHEMA") and rolls the whole file back.
--    Dropping and recreating the extension is not a workaround: that would drop the net
--    schema and the cron jobs that call net.http_post. Those calls are already
--    schema-qualified, so the extension stays where Supabase installed it.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    execute $c$comment on extension pg_net is 'Stays in public. pg_net does not support ALTER EXTENSION SET SCHEMA (SQLSTATE 0A000). Do not drop and recreate it; cron jobs call net.http_post.'$c$;
  end if;
end $$;

-- 3. New tables in public should not be granted to anon/authenticated by default.
--    Existing grants are unchanged. Row-level security still decides rows.
do $$
declare r text;
begin
  foreach r in array array['postgres', 'supabase_admin'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('alter default privileges for role %I in schema public revoke all on tables from anon, authenticated, public', r);
      execute format('alter default privileges for role %I in schema public revoke all on sequences from anon, authenticated, public', r);
      execute format('alter default privileges for role %I in schema public revoke all on functions from anon, authenticated, public', r);
    end if;
  end loop;
end $$;

-- 4. buyers is the shared county-buyer list. It has no owner column; every signed-in user can read it.
--    A person's own contacts live in buyer_contacts, which stays limited to that account.
comment on policy "buyers readable when signed in" on public.buyers is
  'Shared county buyer list with no owner column. Private contacts are buyer_contacts.';

-- 5. Call auth.uid() once per policy, not once per row.
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for all
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "own searches" on public.searches;
create policy "own searches" on public.searches for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own deals" on public.deals;
create policy "own deals" on public.deals for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own buyer contacts" on public.buyer_contacts;
create policy "own buyer contacts" on public.buyer_contacts for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own calls" on public.calls;
create policy "own calls" on public.calls for select
  using ((select auth.uid()) = user_id);

drop policy if exists "own audit log" on public.audit_log;
create policy "own audit log" on public.audit_log for select
  using ((select auth.uid()) = user_id);

drop policy if exists "write own audit log" on public.audit_log;
create policy "write own audit log" on public.audit_log for insert
  with check ((select auth.uid()) = user_id and approved_by_user = true);

drop policy if exists "own deal parties" on public.deal_parties;
create policy "own deal parties" on public.deal_parties for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own deal events" on public.deal_events;
create policy "own deal events" on public.deal_events for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own leads" on public.leads;
create policy "own leads" on public.leads for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own outbox" on public.outbox;
create policy "own outbox" on public.outbox for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own devices" on public.devices;
create policy "own devices" on public.devices for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own threads" on public.sms_threads;
create policy "own threads" on public.sms_threads for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own campaigns" on public.sms_campaigns;
create policy "own campaigns" on public.sms_campaigns for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own messages read" on public.sms_messages;
create policy "own messages read" on public.sms_messages for select
  using ((select auth.uid()) = user_id);

drop policy if exists "own messages write" on public.sms_messages;
create policy "own messages write" on public.sms_messages for insert
  with check ((select auth.uid()) = user_id and status in ('draft', 'queued'));

drop policy if exists "own messages edit" on public.sms_messages;
create policy "own messages edit" on public.sms_messages for update
  using ((select auth.uid()) = user_id and status in ('draft', 'queued'))
  with check ((select auth.uid()) = user_id and status in ('draft', 'queued', 'cancelled'));

drop policy if exists "own messages delete" on public.sms_messages;
create policy "own messages delete" on public.sms_messages for delete
  using ((select auth.uid()) = user_id and status = 'draft');

drop policy if exists "own usage" on public.usage_daily;
create policy "own usage" on public.usage_daily for select
  using ((select auth.uid()) = user_id);

drop policy if exists "read own billing" on public.billing_accounts;
create policy "read own billing" on public.billing_accounts for select
  using ((select auth.uid()) = user_id);

drop policy if exists "read own subscriptions" on public.subscriptions;
create policy "read own subscriptions" on public.subscriptions for select
  using ((select auth.uid()) = user_id);

drop policy if exists "own deal files read" on storage.objects;
create policy "own deal files read" on storage.objects for select to authenticated
  using (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "own deal files write" on storage.objects;
create policy "own deal files write" on storage.objects for insert to authenticated
  with check (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "own deal files delete" on storage.objects;
create policy "own deal files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'deal-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 6. Cap auto-added Lead deals and the matching "reach the owner" tasks.
--    Keep the 200 newest lead-stage deals per account. Older ones are marked dead.
with ranked as (
  select id, row_number() over (partition by user_id order by created_at desc) as n
  from public.deals
  where stage = 'lead'
), extra as (
  select id from ranked where n > 200
)
update public.deals d
set stage = 'dead',
    next_step = 'Archived automatically: this account was over the 200 lead-deal cap',
    updated_at = now()
from extra e
where d.id = e.id;

update public.deal_events e
set done_at = coalesce(e.done_at, now())
where e.kind = 'followup'
  and e.done_at is null
  and e.deal_id in (
    select id from public.deals
    where stage = 'dead' and next_step = 'Archived automatically: this account was over the 200 lead-deal cap'
  );

with ranked as (
  select id, row_number() over (partition by user_id order by created_at desc) as n
  from public.deal_events
  where kind = 'followup' and done_at is null and task_key like 'lead-offer:%'
)
update public.deal_events e
set done_at = now()
from ranked r
where e.id = r.id and r.n > 200;

-- 7. Attribution on the waitlist, copied onto the profile, and a contact form.
alter table public.waitlist add column if not exists attribution jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists attribution jsonb not null default '{}'::jsonb;

drop function if exists public.join_waitlist(text, text, text, text);
create or replace function public.join_waitlist(
  p_email text,
  p_role text default null,
  p_market text default null,
  p_source text default null,
  p_attribution jsonb default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  attr jsonb := case when jsonb_typeof(p_attribution) = 'object' then p_attribution else '{}'::jsonb end;
begin
  if length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  insert into public.waitlist (email, role, market, source, attribution)
  values (
    e,
    left(nullif(trim(p_role), ''), 40),
    left(nullif(trim(p_market), ''), 80),
    left(nullif(trim(p_source), ''), 120),
    attr
  )
  on conflict (lower(email)) do update
    set role = coalesce(excluded.role, waitlist.role),
        market = coalesce(excluded.market, waitlist.market),
        attribution = waitlist.attribution || excluded.attribution,
        unsubscribed_at = null,
        welcome_sent_at = case when waitlist.unsubscribed_at is not null then null else waitlist.welcome_sent_at end;
  return true;
end;
$$;
revoke all on function public.join_waitlist(text, text, text, text, jsonb) from public;
grant execute on function public.join_waitlist(text, text, text, text, jsonb) to anon, authenticated;

create or replace function public.copy_waitlist_attribution()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  addr text;
  attr jsonb;
begin
  if new.attribution is not null and new.attribution <> '{}'::jsonb then
    return new;
  end if;
  select lower(u.email) into addr from auth.users u where u.id = new.id;
  if addr is null then
    return new;
  end if;
  select w.attribution into attr from public.waitlist w where lower(w.email) = addr;
  if attr is not null and attr <> '{}'::jsonb then
    new.attribution := attr;
  end if;
  return new;
end;
$$;
revoke all on function public.copy_waitlist_attribution() from public, anon, authenticated;

drop trigger if exists copy_waitlist_attribution on public.profiles;
create trigger copy_waitlist_attribution
  before insert on public.profiles
  for each row execute function public.copy_waitlist_attribution();

-- 8. Rate limit used by the waitlist edge function (service role only).
create table if not exists public.rate_buckets (
  bucket text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 0
);
alter table public.rate_buckets enable row level security;
revoke all on public.rate_buckets from public, anon, authenticated;

create or replace function public.rate_allow(p_key text, p_limit integer, p_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if p_limit < 1 or p_seconds < 1 then
    return false;
  end if;
  insert into public.rate_buckets (bucket, window_start, hits)
  values (left(coalesce(p_key, ''), 200), now(), 1)
  on conflict (bucket) do update
    set hits = case
          when rate_buckets.window_start < now() - make_interval(secs => p_seconds) then 1
          else rate_buckets.hits + 1
        end,
        window_start = case
          when rate_buckets.window_start < now() - make_interval(secs => p_seconds) then now()
          else rate_buckets.window_start
        end
  returning hits into n;
  return n <= p_limit;
end;
$$;
revoke all on function public.rate_allow(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_allow(text, integer, integer) to service_role;

-- 9. Contact form on /contact.
create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text,
  topic text,
  note text,
  created_at timestamptz not null default now()
);
alter table public.contact_messages enable row level security;
revoke all on public.contact_messages from public, anon, authenticated;

create or replace function public.send_contact(
  p_email text,
  p_name text default null,
  p_topic text default null,
  p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
begin
  if length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_note, ''))) < 2 then
    raise exception 'invalid note' using errcode = '22023';
  end if;
  insert into public.contact_messages (email, name, topic, note)
  values (
    e,
    left(nullif(trim(p_name), ''), 80),
    left(nullif(trim(p_topic), ''), 80),
    left(trim(p_note), 2000)
  );
  return true;
end;
$$;
revoke all on function public.send_contact(text, text, text, text) from public;
grant execute on function public.send_contact(text, text, text, text) to anon, authenticated;
