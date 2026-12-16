-- Waitlist spots (Elijah, Dec 14, 1:03 AM Central: "anytime someone puts their email in make it so they are
-- automatically awarded a waitinglist spot and have that be part of the welcome email it should also be reflected
-- on the site, it's a live counter"; Dec 15: both Gmail sign-ups are real and get spots).
--   spot              the person's number on the waitlist, given once, in join order, never reused or renumbered
--   is_test           test rows (reserved example domains, or set by hand) get no spot and aren't counted
--   spot_note_sent_at when the one-time "your spot" note went to people who joined before spots existed
-- waitlist_count() is public (anon) for the site's live counter: it returns a number only, never a row.
-- Safe to re-run.

alter table public.waitlist add column if not exists spot integer;
alter table public.waitlist add column if not exists is_test boolean not null default false;
alter table public.waitlist add column if not exists spot_note_sent_at timestamptz;
create unique index if not exists waitlist_spot_key on public.waitlist (spot) where spot is not null;

-- Reserved example domains are never real people.
update public.waitlist set is_test = true
where not is_test and split_part(lower(email), '@', 2) in ('example.com', 'example.org', 'example.net');

-- Backfill: real rows without a spot, numbered after any existing spots, in join order.
with numbered as (
  select id, row_number() over (order by created_at, id) as n
  from public.waitlist
  where not is_test and spot is null
)
update public.waitlist w
set spot = coalesce((select max(spot) from public.waitlist), 0) + numbered.n
from numbered
where w.id = numbered.id;

-- New rows get the next spot. A re-join (on conflict do update) keeps the spot it already has, and because the
-- number is max + 1 under a lock (not a sequence), a re-join never burns a number.
create or replace function public.waitlist_assign_spot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if split_part(lower(new.email), '@', 2) in ('example.com', 'example.org', 'example.net') then
    new.is_test := true;
  end if;
  if coalesce(new.is_test, false) or new.spot is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('public.waitlist.spot'));
  -- an existing row for this email (a re-join) keeps its spot; the insert becomes an update
  if exists (select 1 from public.waitlist where lower(email) = lower(new.email)) then
    return new;
  end if;
  select coalesce(max(spot), 0) + 1 into new.spot from public.waitlist;
  return new;
end;
$$;
revoke all on function public.waitlist_assign_spot() from public, anon, authenticated;

drop trigger if exists waitlist_assign_spot on public.waitlist;
create trigger waitlist_assign_spot
  before insert on public.waitlist
  for each row execute function public.waitlist_assign_spot();

-- Marking a row as a test later frees nothing: spots are never renumbered, so nobody's number changes.

-- The live counter: how many real people are on the waitlist.
create or replace function public.waitlist_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.waitlist where not is_test;
$$;
revoke all on function public.waitlist_count() from public;
grant execute on function public.waitlist_count() to anon, authenticated;
