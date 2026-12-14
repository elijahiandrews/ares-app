-- My rentals (Scale Plan 10M §7.1; Elijah, Dec 9, 7:54 PM Central: "build it, 20 rentals").
-- A landlord keeps their rentals in the app and sees each one's value from county sales, the ZIP's price trend
-- and how many active cash buyers work that ZIP. Free plan: up to 20 rentals. Paid plans: no cap
-- (default on the clock, Dec 9). Values come from the `rentals` function (shared county cache), never stored here.
-- Additive only: one new table, one trigger, one read function. Safe to re-run.

create table if not exists public.user_rentals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  address text not null,
  zip text not null check (zip ~ '^\d{5}$'),
  -- null when the house is outside a loaded market: it is saved and valued once that county is loaded
  parcel_id text,
  sqft integer,
  year_built integer,
  lat double precision,
  lng double precision,
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists user_rentals_user on public.user_rentals (user_id, created_at);
create unique index if not exists user_rentals_one_parcel on public.user_rentals (user_id, parcel_id) where parcel_id is not null;
create unique index if not exists user_rentals_one_address on public.user_rentals (user_id, upper(address), zip) where parcel_id is null;

alter table public.user_rentals enable row level security;
revoke all on public.user_rentals from anon;
grant select, delete on public.user_rentals to authenticated;
grant update (note) on public.user_rentals to authenticated;
-- inserts go through the `rentals` function (it finds the parcel first); the owner reads, edits the note and deletes
drop policy if exists "owner reads rentals" on public.user_rentals;
create policy "owner reads rentals" on public.user_rentals for select to authenticated using (user_id = auth.uid());
drop policy if exists "owner edits rental note" on public.user_rentals;
create policy "owner edits rental note" on public.user_rentals for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "owner removes rentals" on public.user_rentals;
create policy "owner removes rentals" on public.user_rentals for delete to authenticated using (user_id = auth.uid());

-- How many rentals an account may keep: 20 on the free plan (engine RENTALS_FREE), no cap on paid or comped plans.
create or replace function public.rentals_cap(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case when public.effective_plan(p_user) = 'explore' then 20 else null end;
$$;
revoke all on function public.rentals_cap(uuid) from public, anon, authenticated;
grant execute on function public.rentals_cap(uuid) to service_role;

-- The cap is checked in the database, so no client or function bug can go past it.
create or replace function public.enforce_rentals_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cap integer := public.rentals_cap(new.user_id);
  used integer;
begin
  if cap is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('rentals:' || new.user_id::text));
  select count(*) into used from public.user_rentals where user_id = new.user_id;
  if used >= cap then
    raise exception 'rentals_cap: The free plan keeps up to % rentals. Desk keeps as many as you own.', cap using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists rentals_cap on public.user_rentals;
create trigger rentals_cap before insert on public.user_rentals for each row execute function public.enforce_rentals_cap();

