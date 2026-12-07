-- Dec 7 (Elijah: "match them"): the free trial is 30 days on Desk and Desk Pro (card at checkout, one per
-- account). The billing functions need these pieces from 0028, which was never applied. Safe to re-run.
-- Plans, Explore and plan_gate are untouched (that pricing decision is on hold).

-- A subscription counts as paid once an invoice with money on it is paid. A Founder seat whose
-- subscription ends before that (a cancelled or unconverted trial) goes back to the 100 instead of lapsing.
alter table public.subscriptions add column if not exists paid boolean not null default false;

create or replace function public.mark_subscription_paid(p_subscription text)
returns void
language sql
security definer
set search_path = public
as $$
  update subscriptions set paid = true, updated_at = now() where stripe_subscription_id = p_subscription and not paid;
$$;

create or replace function public.reopen_founder_seat(p_subscription text)
returns void
language sql
security definer
set search_path = public
as $$
  update founder_seats
     set status = 'open', user_id = null, held_until = null, checkout_session_id = null, stripe_subscription_id = null, taken_at = null
   where stripe_subscription_id = p_subscription and status = 'taken';
$$;

revoke all on function public.mark_subscription_paid(text) from public, anon, authenticated;
revoke all on function public.reopen_founder_seat(text) from public, anon, authenticated;
grant execute on function public.mark_subscription_paid(text) to service_role;
grant execute on function public.reopen_founder_seat(text) to service_role;

