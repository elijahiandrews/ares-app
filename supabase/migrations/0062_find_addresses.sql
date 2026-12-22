-- Every address in the system, searchable. The search box could only see Detroit, the desk's own rows and recent sales in
-- three markets; this covers every loaded property (market_parcels) and every recorded sale with an address (market_deals).
-- Service role only: people reach it through the `lookup` function, which rate-limits it.

-- "0303 East Marston St." -> "303 MARSTON ST": no padding zeros, no direction, no city after a comma, one spacing. The
-- engine's addressSearch.ts builds the same shape from typed text, then checks the direction and the rest itself.
create or replace function public.addr_key(a text)
returns text
language sql
immutable
parallel safe
strict
as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(btrim(regexp_replace(upper(split_part(a, ',', 1)), '[\s.#]+', ' ', 'g')), '^(.*[A-Z]) 0+(\d+)$', '\2 \1'),
      '^0*(\d+)(?:-\d+)?', '\1'),
    '^(\d+[A-Z]?) (?:N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST|NORTHEAST|NORTHWEST|SOUTHEAST|SOUTHWEST) (?!(?:ST|STREET|AVE|AVENUE|RD|ROAD|BLVD|DR|DRIVE|CT|COURT|PL|PLACE|LN|LANE|PKWY|TER|CIR|WAY|HWY)(?: |$))', '\1 ')
$$;
revoke all on function public.addr_key(text) from public, anon, authenticated;
grant execute on function public.addr_key(text) to service_role;

create index if not exists market_parcels_addr on public.market_parcels (public.addr_key(data->>'address') text_pattern_ops);

-- A recorded sale can name many addresses (portfolio deeds), so they get their own small table, kept in step by a trigger.
create table if not exists public.market_deal_addresses (
  market   text not null,
  deal_key text not null,
  n        int  not null,
  address  text not null,
  zip      text,
  primary key (market, deal_key, n),
  foreign key (market, deal_key) references public.market_deals (market, deal_key) on delete cascade
);
alter table public.market_deal_addresses enable row level security;
revoke all on public.market_deal_addresses from anon, authenticated;
create index if not exists market_deal_addresses_addr on public.market_deal_addresses (public.addr_key(address) text_pattern_ops);

create or replace function public.keep_deal_addresses()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.data->'addresses' is not distinct from old.data->'addresses' and new.zip is not distinct from old.zip then
      return null;
    end if;
    delete from public.market_deal_addresses where market = new.market and deal_key = new.deal_key;
  end if;
  if jsonb_typeof(new.data->'addresses') = 'array' then
    insert into public.market_deal_addresses (market, deal_key, n, address, zip)
    select new.market, new.deal_key, x.n, x.a, new.zip
    from jsonb_array_elements_text(new.data->'addresses') with ordinality x(a, n)
    where btrim(x.a) <> ''
    on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public.keep_deal_addresses() from public, anon, authenticated;
drop trigger if exists keep_deal_addresses on public.market_deals;
create trigger keep_deal_addresses after insert or update on public.market_deals
  for each row execute function public.keep_deal_addresses();

insert into public.market_deal_addresses (market, deal_key, n, address, zip)
select d.market, d.deal_key, x.n, x.a, d.zip
from public.market_deals d
cross join lateral jsonb_array_elements_text(case when jsonb_typeof(d.data->'addresses') = 'array' then d.data->'addresses' else '[]'::jsonb end) with ordinality x(a, n)
where btrim(x.a) <> ''
on conflict do nothing;

-- Records whose key starts with one of the given texts. p_exact: the street as typed; p_loose: its first letters, for typos.
-- p_near: the desk's own ZIPs, looked at in full so a common address ("100 MAIN ST") shows theirs first.
create or replace function public.find_addresses(p_exact text[], p_loose text[] default '{}', p_zip text default null, p_state text default null, p_near text[] default '{}')
returns table (kind text, market text, id text, n int, address text, zip text, state text)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select x as k, x || chr(1114111) as z, 250 as lim, false as near from unnest(p_exact) x where length(x) >= 3
    union all select x, x || chr(1114111), 250, false from unnest(p_loose) x where length(x) >= 3
    union all select x, x || chr(1114111), 60, true from unnest(p_exact) x where length(x) >= 3 and p_zip is null and cardinality(p_near) > 0
  )
  select distinct on (r.kind, r.market, r.id, r.n) r.* from (
    select 'p'::text as kind, p.market, p.parcel_id as id, 0 as n, p.data->>'address' as address, p.zip, p.data->>'marketState' as state
    from q cross join lateral (
      select * from public.market_parcels m
      where public.addr_key(m.data->>'address') ~>=~ q.k and public.addr_key(m.data->>'address') ~<~ q.z
        and (p_zip is null or m.zip = p_zip) and (p_state is null or m.data->>'marketState' = p_state)
        and (not q.near or m.zip = any (p_near))
      limit q.lim
    ) p
    union all
    select 'd', p.market, p.deal_key, p.n, p.address, p.zip, case when p.market like 'florida%' then 'FL' when p.market = 'cook' then 'IL' else upper(left(p.market, 2)) end
    from q cross join lateral (
      select * from public.market_deal_addresses m
      where public.addr_key(m.address) ~>=~ q.k and public.addr_key(m.address) ~<~ q.z
        and (p_zip is null or m.zip = p_zip)
        and (p_state is null or p_state = case when m.market like 'florida%' then 'FL' when m.market = 'cook' then 'IL' else upper(left(m.market, 2)) end)
        and (not q.near or m.zip = any (p_near))
      limit 60
    ) p
  ) r
$$;
revoke all on function public.find_addresses(text[], text[], text, text, text[]) from public, anon, authenticated;
grant execute on function public.find_addresses(text[], text[], text, text, text[]) to service_role;
