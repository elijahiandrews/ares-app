-- Closer's picks (from the retired Detroit desk; Elijah 2026-12-07: "the app replaces the desk").
-- Additive only: new nullable columns and one read function. No existing row changes.
--
-- 1. Back taxes and liens on a deal: what the user found (status, amount owed, where and when they checked).
--    Shown on the deal and in Closer's checklist (engine closer.ts). Acq.Desk never fills these from a guess:
--    the county treasurer or the title commitment is the source, and the user types what it says.
-- 2. The user's own title company and lender, set once (Settings). Closer names them in its checklist steps.
--    They live on the desk owner's profile; teammates read them through desk_closer_picks().

alter table public.deals add column if not exists tax_status text
  check (tax_status is null or tax_status in ('current', 'delinquent', 'forfeited', 'unknown'));
alter table public.deals add column if not exists tax_owed integer check (tax_owed is null or tax_owed >= 0);
alter table public.deals add column if not exists tax_source text;
alter table public.deals add column if not exists tax_checked_at timestamptz;

alter table public.profiles add column if not exists title_company text;
alter table public.profiles add column if not exists title_contact text;
alter table public.profiles add column if not exists lender text;
alter table public.profiles add column if not exists lender_contact text;

-- The desk's picks, for the owner and every teammate (profiles rows are readable only by their owner).
create or replace function public.desk_closer_picks()
returns table (title_company text, title_contact text, lender text, lender_contact text)
language sql stable security definer set search_path = public as $$
  select p.title_company, p.title_contact, p.lender, p.lender_contact
  from public.profiles p
  where p.id = public.my_desk();
$$;
revoke all on function public.desk_closer_picks() from public, anon;
grant execute on function public.desk_closer_picks() to authenticated;
