-- RELLM phase 1a (project doc "RELLM Spec" §2a): a brain for each account.
-- account_memory: what the account's brain remembers (decisions, standing orders; patterns, voice and relationships later).
-- account_calibration: each closed deal's estimate against what really happened (filled by outcome capture, desk feature 6).
-- Row-level security by desk (public.my_desk(), so Desk Pro seats share one brain). Rows go when the account is deleted.
-- Additive only: no existing table, policy or function changes. The `brain` function and the model switch read these.

create table if not exists public.account_memory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  seat_id uuid references auth.users on delete set null,
  kind text not null check (kind in ('decision', 'pattern', 'voice', 'relationship', 'order')),
  content text not null check (char_length(content) <= 2000),
  facts jsonb not null default '{}'::jsonb,
  source_table text,
  source_id uuid,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
create index if not exists account_memory_user on public.account_memory (user_id, kind, created_at desc) where deleted_at is null;
-- one memory per source row and kind (a re-saved approval doesn't double up)
create unique index if not exists account_memory_source on public.account_memory (source_table, source_id, kind) where source_id is not null;

create table if not exists public.account_calibration (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  deal_id uuid references public.deals on delete cascade,
  metric text not null check (metric in ('rehab', 'arv', 'days')),
  estimate numeric not null check (estimate > 0),
  actual numeric not null check (actual > 0),
  closed_at date not null default current_date,
  created_at timestamptz not null default now(),
  unique (user_id, deal_id, metric)
);
create index if not exists account_calibration_user on public.account_calibration (user_id, metric, closed_at desc);

alter table public.account_memory enable row level security;
alter table public.account_calibration enable row level security;

-- The desk reads its own brain, can edit what a memory says and can forget it (soft delete). Only the server adds rows.
drop policy if exists "desk reads its brain" on public.account_memory;
create policy "desk reads its brain" on public.account_memory for select to authenticated using (user_id = public.my_desk());
drop policy if exists "desk edits its brain" on public.account_memory;
create policy "desk edits its brain" on public.account_memory for update to authenticated using (user_id = public.my_desk()) with check (user_id = public.my_desk());
revoke all on public.account_memory from anon, authenticated;
grant select on public.account_memory to authenticated;
grant update (content, edited_at, deleted_at) on public.account_memory to authenticated;
grant all on public.account_memory to service_role;

drop policy if exists "desk reads its track record" on public.account_calibration;
create policy "desk reads its track record" on public.account_calibration for select to authenticated using (user_id = public.my_desk());
drop policy if exists "desk resets its track record" on public.account_calibration;
create policy "desk resets its track record" on public.account_calibration for delete to authenticated using (user_id = public.my_desk());
revoke all on public.account_calibration from anon, authenticated;
grant select, delete on public.account_calibration to authenticated;
grant all on public.account_calibration to service_role;

-- ---------- capture (server side, so every app version and every agent feeds the brain) ----------
-- Each capture swallows its own errors: remembering must never stop the user's action.

-- A max offer (or offer range) the user approved on a deal.
create or replace function public.brain_capture_approval()
returns trigger language plpgsql security definer set search_path = public as $$
declare d record;
begin
  if new.kind <> 'offer' or coalesce(new.body, '') !~ '^(Max offer approved|Offer range approved)' then return new; end if;
  begin
    select id, user_id, zip, sqft, year_built, arv_low, max_offer into d from public.deals where id = new.deal_id;
    if d.id is null then return new; end if;
    insert into public.account_memory (user_id, seat_id, kind, content, facts, source_table, source_id)
    values (d.user_id, auth.uid(), 'decision', left(new.body, 2000),
      jsonb_build_object('action', 'approved', 'dealId', d.id, 'zip', d.zip, 'sqft', d.sqft, 'yearBuilt', d.year_built, 'arvLow', d.arv_low, 'maxOffer', d.max_offer),
      'deal_events', new.id)
    on conflict do nothing;
  exception when others then
    raise warning 'brain_capture_approval: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists brain_capture_approval on public.deal_events;
create trigger brain_capture_approval after insert on public.deal_events for each row execute function public.brain_capture_approval();

-- A deal the user passed on (moved to dead).
create or replace function public.brain_capture_pass()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage <> 'dead' or old.stage = 'dead' then return new; end if;
  begin
    insert into public.account_memory (user_id, seat_id, kind, content, facts, source_table, source_id)
    values (new.user_id, auth.uid(), 'decision', 'Passed on a deal at the ' || replace(old.stage, '_', ' ') || ' stage',
      jsonb_build_object('action', 'passed', 'dealId', new.id, 'fromStage', old.stage, 'zip', new.zip, 'sqft', new.sqft, 'yearBuilt', new.year_built, 'arvLow', new.arv_low, 'maxOffer', new.max_offer),
      'deals', new.id)
    on conflict do nothing;
  exception when others then
    raise warning 'brain_capture_pass: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists brain_capture_pass on public.deals;
create trigger brain_capture_pass after update of stage on public.deals for each row execute function public.brain_capture_pass();

-- A standing order given through Talk to your agents ("never text after 7 PM", "focus on 48224").
-- The same words as the engine's `standingOrder` (packages/rellm/src/memory.ts). Orders that break a rule are still
-- stored, but the brain never treats them as active (`activeOrders` checks every one against the rules).
create or replace function public.brain_capture_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.body, '') !~* '\m(always|never|from now on|every time|going forward|each time|don''?t ever|stop (doing|sending|adding)|focus on|only (show|add|send|text|look at)|until i say)\M' then
    return new;
  end if;
  begin
    insert into public.account_memory (user_id, seat_id, kind, content, facts, source_table, source_id)
    values (new.user_id, auth.uid(), 'order', left(new.body, 2000), jsonb_build_object('channel', new.channel), 'agent_commands', new.id)
    on conflict do nothing;
  exception when others then
    raise warning 'brain_capture_order: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists brain_capture_order on public.agent_commands;
create trigger brain_capture_order after insert on public.agent_commands for each row execute function public.brain_capture_order();

revoke all on function public.brain_capture_approval(), public.brain_capture_pass(), public.brain_capture_order() from public, anon, authenticated;

-- The brain's model switch (RELLM Spec §6): off until Elijah sets a model budget. 'true' plus a configured model
-- (app_config.brain_model) and the ANTHROPIC_API_KEY secret turns the model path on for open questions.
insert into public.app_config (key, value) values ('brain_model_enabled', 'false') on conflict (key) do nothing;
