-- Billing (Payments Rollout, 2026-11-28): Stripe subscriptions, the 100 Founder seats, the waitlist
-- head start, and who gets the agents after launch. Only the service role (the `billing` and
-- `billing-hook` functions) writes any of this. Users can read their own billing row and subscriptions.
-- Prices live in Stripe and are looked up by lookup key: founder_monthly, founder_annual,
-- standard_monthly, standard_annual.

-- One row per account: the Stripe customer and the current billing state. Kept out of `profiles`
-- because users can edit their own profile; nobody but the server can edit this.
create table if not exists public.billing_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text unique,
  status text,                       -- best Stripe status across the account's subscriptions (null = never subscribed)
  is_founder boolean not null default false,
  comped boolean not null default false,  -- beta and test accounts: agents keep running without a subscription
  updated_at timestamptz not null default now()
);
alter table public.billing_accounts enable row level security;
drop policy if exists "read own billing" on public.billing_accounts;
create policy "read own billing" on public.billing_accounts for select using (user_id = auth.uid());
revoke insert, update, delete on public.billing_accounts from anon, authenticated;

create table if not exists public.subscriptions (
  stripe_subscription_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null,
  price_lookup_key text,
  is_founder boolean not null default false,
  founder_seat_no integer,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_user_idx on public.subscriptions (user_id);
alter table public.subscriptions enable row level security;
drop policy if exists "read own subscriptions" on public.subscriptions;
create policy "read own subscriptions" on public.subscriptions for select using (user_id = auth.uid());
revoke insert, update, delete on public.subscriptions from anon, authenticated;

-- Exactly 100 Founder seats. A seat is held while its buyer is on the Checkout page, taken when
-- they pay, and lapsed for good when that subscription ends. Lapsed seats are never resold.
create table if not exists public.founder_seats (
  seat_no integer primary key check (seat_no between 1 and 100),
  status text not null default 'open' check (status in ('open', 'held', 'taken', 'lapsed')),
  user_id uuid references auth.users(id) on delete set null,
  held_until timestamptz,
  checkout_session_id text,
  stripe_subscription_id text,
  taken_at timestamptz
);
insert into public.founder_seats (seat_no) select g from generate_series(1, 100) g on conflict do nothing;
alter table public.founder_seats enable row level security;
-- No policies: service role only. The public sees only the count, through founder_seats_left().

-- Stripe event ids already handled, so a retried webhook is never applied twice.
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;

-- Launch times (midnight Central). Change them here, not in code.
insert into public.app_config (key, value) values
  ('billing_waitlist_open_at', '2027-01-01T06:00:00Z'),  -- waitlist head start opens
  ('billing_public_open_at',   '2027-01-02T06:00:00Z'),  -- everyone else
  ('billing_enforce_at',       '2027-01-01T06:00:00Z')   -- from here on, agents run only for paid or comped accounts
on conflict (key) do nothing;

-- Hold the lowest open seat for this user (or return the seat they already hold). Expired holds go
-- back to open first. Returns null when all 100 are gone, or when the user already has a taken seat.
create or replace function public.hold_founder_seat(p_user uuid, p_minutes integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare s integer;
begin
  update founder_seats set status = 'open', user_id = null, held_until = null, checkout_session_id = null
   where status = 'held' and held_until < now();
  if exists (select 1 from founder_seats where user_id = p_user and status = 'taken') then
    return null;
  end if;
  select seat_no into s from founder_seats where user_id = p_user and status = 'held' limit 1;
  if s is not null then
    update founder_seats set held_until = now() + make_interval(mins => p_minutes) where seat_no = s;
    return s;
  end if;
  select seat_no into s from founder_seats where status = 'open' order by seat_no limit 1 for update skip locked;
  if s is null then
    return null;
  end if;
  update founder_seats set status = 'held', user_id = p_user, held_until = now() + make_interval(mins => p_minutes)
   where seat_no = s;
  return s;
end;
$$;

-- Link the held seat to its Checkout Session (so the webhook can find it).
create or replace function public.attach_founder_session(p_seat integer, p_user uuid, p_session text)
returns void
language sql
security definer
set search_path = public
as $$
  update founder_seats set checkout_session_id = p_session
   where seat_no = p_seat and user_id = p_user and status = 'held';
$$;

-- Checkout finished: the held seat is taken. Returns the seat number, or null when no hold matched
-- (for example it expired first); the subscription then stays on the Founder price it was sold at.
create or replace function public.take_founder_seat(p_session text, p_subscription text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare s integer;
begin
  update founder_seats
     set status = 'taken', stripe_subscription_id = p_subscription, taken_at = now(), held_until = null
   where checkout_session_id = p_session and status in ('held', 'open')
   returning seat_no into s;
  return s;
end;
$$;

create or replace function public.release_founder_seat(p_session text)
returns void
language sql
security definer
set search_path = public
as $$
  update founder_seats set status = 'open', user_id = null, held_until = null, checkout_session_id = null
   where checkout_session_id = p_session and status = 'held';
$$;

-- The subscription ended (canceled / unpaid): the seat is gone for good.
create or replace function public.lapse_founder_seat(p_subscription text)
returns void
language sql
security definer
set search_path = public
as $$
  update founder_seats set status = 'lapsed' where stripe_subscription_id = p_subscription and status = 'taken';
$$;

-- Recompute billing_accounts.status from the account's subscriptions: a live one wins, else the newest.
create or replace function public.refresh_billing_status(p_user uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into billing_accounts (user_id, status, is_founder, updated_at)
  select p_user,
         (select status from subscriptions where user_id = p_user
           order by (status in ('active', 'trialing', 'past_due')) desc, updated_at desc limit 1),
         exists (select 1 from subscriptions where user_id = p_user and is_founder and status in ('active', 'trialing', 'past_due')),
         now()
  on conflict (user_id) do update set status = excluded.status, is_founder = excluded.is_founder, updated_at = now();
$$;

-- Real count for the homepage: seats not yet sold (held seats still count as available).
create or replace function public.founder_seats_left()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from founder_seats where status in ('open', 'held');
$$;

-- When did this email join the waitlist? (Service role only: used for the head start.)
create or replace function public.waitlist_joined_at(p_email text)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select created_at from waitlist where lower(email) = lower(trim(p_email)) limit 1;
$$;

-- Accounts whose agents are due. Before billing_enforce_at every onboarded account runs (as today);
-- from then on only accounts with a live subscription (active, trialing, past_due) or a comp.
create or replace function public.agents_due(p_due timestamptz, p_limit integer)
returns table (id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select p.id
    from profiles p
    left join billing_accounts b on b.user_id = p.id
   where p.onboarded_at is not null
     and p.markets <> '{}'
     and (p.agents_ran_at is null or p.agents_ran_at < p_due)
     and (
       now() < coalesce((select value::timestamptz from app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz)
       or b.comped
       or b.status in ('active', 'trialing', 'past_due')
     )
   order by p.agents_ran_at asc nulls first
   limit p_limit;
$$;

-- May this one account's agents run right now? (Same rule, for the manual "Run agents now" button.)
create or replace function public.agents_allowed(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select now() < coalesce((select value::timestamptz from app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz)
      or coalesce((select comped or status in ('active', 'trialing', 'past_due') from billing_accounts where user_id = p_user), false);
$$;

revoke all on function public.hold_founder_seat(uuid, integer) from public, anon, authenticated;
revoke all on function public.attach_founder_session(integer, uuid, text) from public, anon, authenticated;
revoke all on function public.take_founder_seat(text, text) from public, anon, authenticated;
revoke all on function public.release_founder_seat(text) from public, anon, authenticated;
revoke all on function public.lapse_founder_seat(text) from public, anon, authenticated;
revoke all on function public.refresh_billing_status(uuid) from public, anon, authenticated;
revoke all on function public.waitlist_joined_at(text) from public, anon, authenticated;
revoke all on function public.agents_due(timestamptz, integer) from public, anon, authenticated;
revoke all on function public.agents_allowed(uuid) from public, anon, authenticated;
revoke all on function public.founder_seats_left() from public;
grant execute on function public.founder_seats_left() to anon, authenticated;

-- The accounts that exist today (beta and test) are comped so nothing stops for them at launch.
insert into public.billing_accounts (user_id, comped)
select id, true from public.profiles
on conflict (user_id) do update set comped = true;
