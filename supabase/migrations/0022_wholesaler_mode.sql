-- Wholesaler mode (2026-11-30, Elijah: "add a wholesaler mode"). A third mode next to investor and first-time
-- homebuyer: max offer = fixed-up value x MAO % - repairs - assignment fee (profiles.min_fee), a buyer list
-- (buyer_contacts zips / max_price), deal texts to opted-in buyers the user approves, and the
-- Under contract -> Marketing -> Assigned -> Closed stages (already allowed on deals.stage).
alter table public.profiles drop constraint if exists profiles_mode_check;
alter table public.profiles add constraint profiles_mode_check check (mode in ('investor', 'homebuyer', 'wholesaler'));
comment on column public.profiles.min_fee is 'Investor: profit target per deal. Wholesaler: assignment fee per deal. (Was the wholesale fee.)';
