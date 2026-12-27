-- NEVER APPLY: the Hestia market app was cut on Dec 27, 2026, before this ran anywhere live (tools/guards/allow.json).
-- Hestia, the market loop (Elijah, 2026-12-18: "build the loop, all 4 stages, as its own app called Hestia: free
-- pages bring owners and buyers, their bids make the tool smarter, and the tool brings the wholesalers who feed the
-- market"). Engine: packages/engine/src/marketLoop.ts (tested). Function: `hestia`. App: apps/hestia.
--
--   1. Standing bid     buyer_boxes: a cash buyer confirms their own buy box. Read only by the server, which mixes
--                       it with county-deed buyers (market_buyers) into counts and ranges. Never listed to anyone.
--   2. Seller requests  seller_requests + seller_request_routes: an owner asks to hear from local investors. The
--                       consent is saved word for word. Each request goes to at most 3 desks whose buy box covers
--                       the ZIP. The owner can stop it with one link.
--   3. Deal files       deal_files + deal_file_quotes: one cited package per deal under contract, opened by a
--                       private link. A lender or title company may send terms back. Nothing is accepted or signed.
--   4. Track records    no table: computed from market_buyers (county deeds) and the desk's own closed deals.
--   Without an account: a cash buyer confirms a buy box by email (buyer_boxes.email), and a lender or title company
--   lists itself (funders) and, once a person at Acq.Desk approves it, sees the deal files desks opened to lenders.
--
-- Everything that reaches the public or an outside party is OFF until app_config.hestia_live names it
-- ('bids', 'sellers', 'files', 'quotes', 'records', 'buyers', 'lenders'; comma-separated; empty = all off). Additive and safe to re-run.
-- Nothing here sends a message, and the MAO gate is untouched.

insert into public.app_config (key, value) values ('hestia_live', '') on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. A buyer's own buy box
-- ---------------------------------------------------------------------------------------------------------------
-- A buyer is either signed in to Acq.Desk (user_id) or has no account and proved their email with one link
-- (email + confirmed_at). An email row counts only once confirmed; manage_token is how they change or remove it.
create table if not exists public.buyer_boxes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete cascade,
  email text,
  confirm_token uuid not null default gen_random_uuid(),
  manage_token uuid not null default gen_random_uuid(),
  confirmed_at timestamptz,
  company text,
  zips text[] not null default '{}',
  price_min integer check (price_min is null or price_min >= 0),
  price_max integer check (price_max is null or price_max > 0),
  as_is boolean not null default true,
  funds text not null default 'cash' check (funds in ('cash', 'hard_money', 'either')),
  -- the county-deed profile they say is theirs; 'requested' until proof of the company is checked by a person
  market text,
  market_key text,
  claim text not null default 'none' check (claim in ('none', 'requested', 'verified')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cardinality(zips) <= 60),
  check (user_id is not null or email is not null)
);
create index if not exists buyer_boxes_zips on public.buyer_boxes using gin (zips) where active;
create unique index if not exists buyer_boxes_email on public.buyer_boxes (lower(email)) where email is not null;
create unique index if not exists buyer_boxes_confirm on public.buyer_boxes (confirm_token);
create unique index if not exists buyer_boxes_manage on public.buyer_boxes (manage_token);
alter table public.buyer_boxes enable row level security;
revoke all on public.buyer_boxes from anon, authenticated;
grant select on public.buyer_boxes to authenticated;
drop policy if exists "a buyer reads their own box" on public.buyer_boxes;
create policy "a buyer reads their own box" on public.buyer_boxes for select to authenticated using (user_id = (select auth.uid()));

-- Save the signed-in buyer's box. The app cleans the input first (engine cleanBox); the checks are repeated here.
-- A claim can only be requested, never set to verified, from here.
create or replace function public.save_buyer_box(p_zips text[], p_price_min integer, p_price_max integer, p_as_is boolean, p_funds text, p_company text default null, p_market text default null, p_market_key text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  z text[];
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select coalesce(array_agg(distinct x), '{}') into z from unnest(coalesce(p_zips, '{}')) x where x ~ '^\d{5}$';
  if cardinality(z) = 0 then raise exception 'Add at least one 5-digit ZIP you buy in.'; end if;
  if cardinality(z) > 60 then raise exception 'Keep it to 60 ZIPs or fewer.'; end if;
  if p_price_min is not null and p_price_max is not null and p_price_min > p_price_max then raise exception 'The lowest price is above the highest.'; end if;
  insert into public.buyer_boxes (user_id, company, zips, price_min, price_max, as_is, funds, market, market_key, claim)
  values (me, nullif(left(btrim(coalesce(p_company, '')), 100), ''), z, p_price_min, p_price_max, coalesce(p_as_is, true),
          case when p_funds in ('hard_money', 'either') then p_funds else 'cash' end,
          nullif(p_market, ''), nullif(p_market_key, ''), case when nullif(p_market_key, '') is null then 'none' else 'requested' end)
  on conflict (user_id) do update set
    company = excluded.company, zips = excluded.zips, price_min = excluded.price_min, price_max = excluded.price_max,
    as_is = excluded.as_is, funds = excluded.funds, market = excluded.market, market_key = excluded.market_key,
    -- a verified claim stays verified only while it points at the same profile
    claim = case when buyer_boxes.claim = 'verified' and buyer_boxes.market_key is not distinct from excluded.market_key then 'verified' else excluded.claim end,
    active = true, updated_at = now();
end;
$$;
revoke all on function public.save_buyer_box(text[], integer, integer, boolean, text, text, text, text) from public, anon;
grant execute on function public.save_buyer_box(text[], integer, integer, boolean, text, text, text, text) to authenticated;

create or replace function public.pause_buyer_box(p_active boolean)
returns void language sql security definer set search_path = public as $$
  update public.buyer_boxes set active = coalesce(p_active, false), updated_at = now() where user_id = auth.uid();
$$;
revoke all on function public.pause_buyer_box(boolean) from public, anon;
grant execute on function public.pause_buyer_box(boolean) to authenticated;

-- A person at Acq.Desk checked that this buy box belongs to the company in the deeds it claims (proof of the
-- company). Server only. From then on the bid counts them once, as a confirmed buyer.
create or replace function public.verify_buyer_claim(p_box uuid, p_market text, p_market_key text)
returns void language sql security definer set search_path = public as $$
  update public.buyer_boxes set market = p_market, market_key = p_market_key, claim = 'verified', updated_at = now() where id = p_box;
$$;
revoke all on function public.verify_buyer_claim(uuid, text, text) from public, anon, authenticated;
grant execute on function public.verify_buyer_claim(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Seller requests
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.seller_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null,
  zip text not null check (zip ~ '^\d{5}$'),
  email text,
  phone text,
  note text,
  -- the consent, exactly as the page showed it, and when it was given
  consent_text text not null,
  consent_version text not null,
  consent_at timestamptz not null default now(),
  -- the owner's one-click stop link (acqdesk.app/hestia/stop.html?t=<token>)
  stop_token uuid not null default gen_random_uuid(),
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  check (email is not null or phone is not null)
);
create unique index if not exists seller_requests_stop on public.seller_requests (stop_token);
create index if not exists seller_requests_zip on public.seller_requests (zip, created_at desc);
alter table public.seller_requests enable row level security;
revoke all on public.seller_requests from public, anon, authenticated;

create table if not exists public.seller_request_routes (
  request_id uuid not null references public.seller_requests(id) on delete cascade,
  desk_id uuid not null references public.profiles(id) on delete cascade,
  routed_at timestamptz not null default now(),
  primary key (request_id, desk_id)
);
create index if not exists seller_request_routes_desk on public.seller_request_routes (desk_id, routed_at desc);
alter table public.seller_request_routes enable row level security;
revoke all on public.seller_request_routes from public, anon, authenticated;

-- The requests routed to the signed-in person's desk. A stopped request shows only that it was stopped: the
-- owner's name and contact details are withheld from then on.
create or replace function public.my_seller_requests()
returns table (id uuid, routed_at timestamptz, zip text, address text, name text, email text, phone text, note text, consent_at timestamptz, stopped boolean)
language sql stable security definer set search_path = public as $$
  select r.id, t.routed_at, r.zip,
         case when r.stopped_at is null then r.address end,
         case when r.stopped_at is null then r.name end,
         case when r.stopped_at is null then r.email end,
         case when r.stopped_at is null then r.phone end,
         case when r.stopped_at is null then r.note end,
         r.consent_at, r.stopped_at is not null
  from public.seller_request_routes t
  join public.seller_requests r on r.id = t.request_id
  where t.desk_id = (select public.my_desk())
  order by t.routed_at desc
  limit 200;
$$;
revoke all on function public.my_seller_requests() from public, anon;
grant execute on function public.my_seller_requests() to authenticated;

-- The owner's stop link. No sign-in. True when a request was found (already stopped counts).
create or replace function public.stop_seller_request(p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  update public.seller_requests set stopped_at = coalesce(stopped_at, now()) where stop_token = p_token;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke all on function public.stop_seller_request(uuid) from public;
grant execute on function public.stop_seller_request(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Deal files and the terms sent back on them
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.deal_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,  -- the desk
  deal_id uuid not null references public.deals(id) on delete cascade,
  token uuid not null default gen_random_uuid(),                            -- the private link
  file jsonb not null,                                                      -- engine DealFile
  fingerprint text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '60 days',
  revoked_at timestamptz,
  -- set while the desk has opened this file to listed lenders and title companies in the house's state
  market_open_at timestamptz,
  market_state text,
  contract_price integer
);
create index if not exists deal_files_market on public.deal_files (market_state, market_open_at desc) where market_open_at is not null and revoked_at is null;
create unique index if not exists deal_files_token on public.deal_files (token);
create index if not exists deal_files_deal on public.deal_files (deal_id, created_at desc);
alter table public.deal_files enable row level security;
revoke all on public.deal_files from public, anon, authenticated;
grant select on public.deal_files to authenticated;
drop policy if exists "desk reads its deal files" on public.deal_files;
create policy "desk reads its deal files" on public.deal_files for select to authenticated using (user_id = (select public.my_desk()));

-- The owner or an Acquisitions teammate takes a link back. Viewers can't.
create or replace function public.revoke_deal_file(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.desk_can_write() then raise exception 'You have view-only access to this desk.'; end if;
  update public.deal_files set revoked_at = coalesce(revoked_at, now()) where id = p_id and user_id = public.my_desk();
end;
$$;
revoke all on function public.revoke_deal_file(uuid) from public, anon;
grant execute on function public.revoke_deal_file(uuid) to authenticated;

-- Lenders and title companies who listed themselves. A listing does nothing until its email is confirmed AND a
-- person at Acq.Desk approves it (approve_funder, server only). inbox_token is their private page.
create table if not exists public.funders (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('lender', 'title')),
  company text not null,
  name text not null,
  email text not null,
  states text[] not null default '{}',
  loan_min integer,
  loan_max integer,
  note text,
  confirm_token uuid not null default gen_random_uuid(),
  inbox_token uuid not null default gen_random_uuid(),
  confirmed_at timestamptz,
  approved_at timestamptz,
  paused boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists funders_email on public.funders (lower(email));
create unique index if not exists funders_confirm on public.funders (confirm_token);
create unique index if not exists funders_inbox on public.funders (inbox_token);
alter table public.funders enable row level security;
revoke all on public.funders from public, anon, authenticated;

create or replace function public.approve_funder(p_id uuid, p_approved boolean default true)
returns void language sql security definer set search_path = public as $$
  update public.funders set approved_at = case when coalesce(p_approved, true) then coalesce(approved_at, now()) end where id = p_id and confirmed_at is not null;
$$;
revoke all on function public.approve_funder(uuid, boolean) from public, anon, authenticated;
grant execute on function public.approve_funder(uuid, boolean) to service_role;

create table if not exists public.deal_file_quotes (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.deal_files(id) on delete cascade,
  funder_id uuid references public.funders(id) on delete set null,   -- set when it came from a listed, approved funder
  kind text not null check (kind in ('lender', 'title')),
  company text not null,
  name text not null,
  email text not null,
  amount integer,
  rate numeric,
  points numeric,
  months integer,
  fee integer,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists deal_file_quotes_file on public.deal_file_quotes (file_id, created_at desc);
alter table public.deal_file_quotes enable row level security;
revoke all on public.deal_file_quotes from public, anon, authenticated;
grant select on public.deal_file_quotes to authenticated;
drop policy if exists "desk reads quotes on its deal files" on public.deal_file_quotes;
create policy "desk reads quotes on its deal files" on public.deal_file_quotes for select to authenticated
  using (exists (select 1 from public.deal_files f where f.id = file_id and f.user_id = (select public.my_desk())));

-- Old private links and their quotes go after the link has been dead for 30 days. Seller requests are kept: they
-- are consent records.
select cron.unschedule('hestia-purge') where exists (select 1 from cron.job where jobname = 'hestia-purge');
select cron.schedule('hestia-purge', '23 8 * * *', $cron$
  delete from public.deal_files where coalesce(revoked_at, expires_at) < now() - interval '30 days';
  delete from public.buyer_boxes where user_id is null and confirmed_at is null and created_at < now() - interval '7 days';
  delete from public.funders where confirmed_at is null and created_at < now() - interval '7 days';
$cron$);
