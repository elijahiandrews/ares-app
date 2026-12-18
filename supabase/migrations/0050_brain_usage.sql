-- Hestia Phase 2 groundwork (project doc "Hestia Spec" §6): a hard spending cap and a meter for the brain's model.
-- Nothing here turns the model on. brain_model_enabled stays 'false' and the budget starts at $0, so every
-- answer keeps coming from the rules until Elijah sets a monthly budget (Command Board, Decisions).
--
-- How the cap holds:
--  * brain_reserve() runs before every model call. Under one lock it adds up this month's spend (settled rows at
--    their real cost, open rows at their worst case) and refuses the call if the worst case would pass the budget,
--    or if the desk has used its daily question allowance. A refused call answers from the rules.
--  * brain_settle() replaces the worst case with the real cost from the API's token counts.
--  * A reservation that is never settled (the function died) keeps counting at its worst case, so a crash can
--    only make the cap stricter, never looser.
-- Additive only: no existing table, policy or function changes.

create table if not exists public.brain_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  task text not null,
  model text not null,
  reserved_usd numeric not null check (reserved_usd >= 0),
  cost_usd numeric check (cost_usd >= 0),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  calls integer check (calls >= 0),
  path text check (path in ('model', 'rules')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index if not exists brain_usage_month on public.brain_usage (created_at);
create index if not exists brain_usage_user_day on public.brain_usage (user_id, created_at desc);

alter table public.brain_usage enable row level security;
-- No policies for signed-in users: the meter is read and written by the brain function (service role) only.
revoke all on public.brain_usage from anon, authenticated;

insert into public.app_config (key, value) values
  ('brain_model_budget_usd', '0'),          -- monthly cap across every account, in dollars; 0 = model never called
  ('brain_desk_daily_questions', '20'),     -- model answers per desk per day (Central time); past it, rules answers
  ('brain_model_price', '')                 -- "input,output" dollars per million tokens, from the provider's price page
on conflict (key) do nothing;

/** Spend counted against this month's budget (America/Chicago calendar month). */
create or replace function public.brain_month_spend() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(coalesce(cost_usd, reserved_usd)), 0)
  from public.brain_usage
  where created_at >= (date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago');
$$;

/**
 * Reserve room for one model answer. Returns the reservation id, or null when the budget or the desk's daily
 * allowance says no (the caller then answers from the rules).
 */
create or replace function public.brain_reserve(p_user uuid, p_task text, p_model text, p_worst_usd numeric) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare
  v_budget numeric;
  v_daily integer;
  v_used_today integer;
  v_id uuid;
begin
  if p_worst_usd is null or p_worst_usd <= 0 then return null; end if;
  perform pg_advisory_xact_lock(hashtext('brain_budget'));
  select coalesce(nullif(value, '')::numeric, 0) into v_budget from public.app_config where key = 'brain_model_budget_usd';
  select coalesce(nullif(value, '')::integer, 0) into v_daily from public.app_config where key = 'brain_desk_daily_questions';
  if coalesce(v_budget, 0) <= 0 or coalesce(v_daily, 0) <= 0 then return null; end if;
  if public.brain_month_spend() + p_worst_usd > v_budget then return null; end if;
  select count(*) into v_used_today from public.brain_usage
   where user_id = p_user
     and created_at >= (date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago');
  if v_used_today >= v_daily then return null; end if;
  insert into public.brain_usage (user_id, task, model, reserved_usd) values (p_user, p_task, p_model, p_worst_usd) returning id into v_id;
  return v_id;
end;
$$;

/** Record what one model answer really used. */
create or replace function public.brain_settle(p_id uuid, p_input integer, p_output integer, p_calls integer, p_cost numeric, p_path text) returns void
language sql volatile security definer set search_path = public as $$
  update public.brain_usage
     set input_tokens = p_input, output_tokens = p_output, calls = p_calls, cost_usd = p_cost, path = p_path, settled_at = now()
   where id = p_id and settled_at is null;
$$;

revoke all on function public.brain_month_spend() from public, anon, authenticated;
revoke all on function public.brain_reserve(uuid, text, text, numeric) from public, anon, authenticated;
revoke all on function public.brain_settle(uuid, integer, integer, integer, numeric, text) from public, anon, authenticated;
grant execute on function public.brain_month_spend() to service_role;
grant execute on function public.brain_reserve(uuid, text, text, numeric) to service_role;
grant execute on function public.brain_settle(uuid, integer, integer, integer, numeric, text) to service_role;
