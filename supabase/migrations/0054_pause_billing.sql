-- 0054: pause instead of cancel (Command request 20261205-pause-not-cancel; approved Dec 5).
-- A paused plan keeps its Stripe subscription (so its price and any Founder seat stay), stops billing through
-- Stripe's pause_collection, and stops the agents: the account's billing status reads 'paused', which is not one of
-- the live statuses has_agent_access() and effective_plan() accept. billing-hook copies pause_collection.resumes_at
-- into subscriptions.paused_until; Stripe resumes on that day and sends the update that clears it.
alter table public.subscriptions add column if not exists paused_until timestamptz;

create or replace function public.refresh_billing_status(p_user uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into billing_accounts (user_id, status, is_founder, updated_at)
  select p_user,
         (select case when status = 'active' and paused_until > now() then 'paused' else status end
            from subscriptions where user_id = p_user
           order by (status in ('active', 'trialing', 'past_due')) desc, updated_at desc limit 1),
         -- a paused Founder subscription is still active at Stripe, so its seat stays
         exists (select 1 from subscriptions where user_id = p_user and is_founder and status in ('active', 'trialing', 'past_due')),
         now()
  on conflict (user_id) do update set status = excluded.status, is_founder = excluded.is_founder, updated_at = now();
$$;
revoke all on function public.refresh_billing_status(uuid) from public, anon, authenticated;

-- one dunning notice per failed invoice attempt (Stripe can deliver an event twice; stripe_events already dedupes ids)
create table if not exists public.dunning_notices (
  invoice_id text not null,
  attempt integer not null,
  user_id uuid references auth.users(id) on delete cascade,
  sent boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (invoice_id, attempt)
);
alter table public.dunning_notices enable row level security;
revoke all on public.dunning_notices from anon, authenticated;
