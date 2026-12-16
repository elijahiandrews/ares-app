-- Waitlist spots reserve Founder seats (Elijah, Dec 15, 11:36 PM Central: "I want the top black bar to be reflective of
-- the number of spots taken. it should be 98"; then, in the question card, "Yes, but release unused seats").
-- The first 100 real waitlist spots (0043) each hold a Founder seat until public signup opens
-- (app_config.billing_public_open_at, Jan 2, 2027 00:00 Central). A reservation ends when that person's seat is taken
-- (they subscribed) or when public signup opens, whichever comes first; an unused one goes back on the counter.
-- founder_seats_left() (the site's top bar, the hero badge, the app) now counts unpaid reservations as taken.
-- hold_founder_seat() keeps reserved seats for their owners: someone without a reservation only gets a seat that
-- isn't reserved. Lapsed seats stay lapsed. Safe to re-run.

-- Emails holding a Founder seat reservation right now (lowercase). Empty once public signup opens.
create or replace function public.founder_reserved_emails()
returns table (email text)
language sql
stable
security definer
set search_path = public
as $$
  select lower(w.email)
  from public.waitlist w
  where not w.is_test
    and w.spot is not null
    and now() < coalesce((select value::timestamptz from public.app_config where key = 'billing_public_open_at'), 'infinity'::timestamptz)
  order by w.spot
  limit 100;
$$;
revoke all on function public.founder_reserved_emails() from public, anon, authenticated;

-- Reservations not yet turned into a paid (taken) seat.
create or replace function public.founder_reservations_unpaid()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.founder_reserved_emails() r
  where not exists (
    select 1
    from public.founder_seats s
    join auth.users u on u.id = s.user_id
    where s.status = 'taken' and lower(u.email) = r.email
  );
$$;
revoke all on function public.founder_reservations_unpaid() from public, anon, authenticated;

-- Seats left = seats not taken or lapsed, minus unpaid reservations. A seat on hold during checkout still counts as
-- left (as before); a reserved person holding one is already counted once, through the reservation.
create or replace function public.founder_seats_left()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(0,
    (select count(*) from public.founder_seats where status in ('open', 'held'))
    - public.founder_reservations_unpaid()
  )::integer;
$$;
grant execute on function public.founder_seats_left() to anon, authenticated;

create or replace function public.hold_founder_seat(p_user uuid, p_minutes integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s integer;
  my_email text;
  reserved boolean;
  free_for_others integer;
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

  select lower(email) into my_email from auth.users where id = p_user;
  reserved := my_email is not null and exists (select 1 from founder_reserved_emails() r where r.email = my_email);
  if not reserved then
    -- open seats beyond the reservations that don't have a seat (held or taken) yet
    select count(*) - (
      select count(*) from founder_reserved_emails() r
      where not exists (
        select 1 from founder_seats fs join auth.users u on u.id = fs.user_id
        where fs.status in ('held', 'taken') and lower(u.email) = r.email
      )
    ) into free_for_others
    from founder_seats where status = 'open';
    if free_for_others <= 0 then
      return null;
    end if;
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
revoke all on function public.hold_founder_seat(uuid, integer) from public, anon, authenticated;

-- For the welcome email: does this email hold a reservation?
create or replace function public.founder_seat_reserved(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.founder_reserved_emails() r where r.email = lower(trim(p_email)));
$$;
revoke all on function public.founder_seat_reserved(text) from public, anon, authenticated;
