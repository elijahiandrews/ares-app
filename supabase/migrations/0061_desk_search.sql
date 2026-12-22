-- One search box over a desk's own deals, leads and contacts (engine addressSearch.ts reads the typed text; this finds the rows).
-- Runs as the caller, so row-level security limits it to their desk. A house that is both a lead and a deal comes back once,
-- as the deal. When nothing contains the text, close spellings come back instead (pg_trgm).
create extension if not exists pg_trgm with schema extensions;

create or replace function public.desk_search(p_text text, p_line text default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
declare
  raw text := left(btrim(coalesce(p_text, '')), 80);
  line text := left(btrim(coalesce(nullif(btrim(p_line), ''), raw)), 80);
  esc_raw text := replace(replace(replace(raw, '\', '\\'), '%', '\%'), '_', '\_');
  esc_line text := replace(replace(replace(line, '\', '\\'), '%', '\%'), '_', '\_');
  digits text := regexp_replace(raw, '\D', '', 'g');
  desk uuid := public.my_desk();
  houses jsonb;
  people jsonb;
begin
  if desk is null or length(raw) < 2 then
    return jsonb_build_object('houses', '[]'::jsonb, 'contacts', '[]'::jsonb);
  end if;

  with h as (
    select distinct on (coalesce(d.address, l.address), coalesce(d.zip, l.zip))
      coalesce(d.address, l.address) as address, coalesce(d.zip, l.zip) as zip, d.id as deal_id, d.stage, d.max_offer, l.id as lead_id, l.owner, l.score
    from (select id, address, zip, stage, max_offer from public.deals where user_id = desk) d
    full join (select id, address, zip, owner, score from public.leads where user_id = desk and status <> 'dismissed') l on upper(l.address) = upper(d.address)
    order by coalesce(d.address, l.address), coalesce(d.zip, l.zip), l.score desc nulls last
  ), hits as (
    select h.*, case
        when address ilike esc_line then 0
        when address ilike esc_line || '%' then 1
        when address ilike '% ' || esc_line || '%' then 2
        when zip = raw then 3
        when owner ilike esc_raw || '%' then 4
        when owner ilike '%' || esc_raw || '%' then 5
      end as rank
    from h
  )
  select jsonb_agg(to_jsonb(x) - 'rank' - 'score' order by x.rank, x.lead_only, x.score desc nulls last, x.address) into houses
  from (select *, (deal_id is null or stage = 'lead') as lead_only from hits where rank is not null order by rank, lead_only, score desc nulls last, address limit 6) x;

  if houses is null and length(line) >= 4 then
    select jsonb_agg(to_jsonb(x) - 'sim' order by x.sim desc, x.address) into houses
    from (
      select * from (
        select distinct on (coalesce(d.address, l.address)) coalesce(d.address, l.address) as address, coalesce(d.zip, l.zip) as zip, d.id as deal_id, d.stage, d.max_offer, l.id as lead_id, l.owner,
          similarity(upper(line), upper(coalesce(d.address, l.address))) as sim
        from (select id, address, zip, stage, max_offer from public.deals where user_id = desk) d
        full join (select id, address, zip, owner from public.leads where user_id = desk and status <> 'dismissed') l on upper(l.address) = upper(d.address)
      ) c
      -- a typed house number has to match; only the street may be misspelled
      where sim >= 0.45 and (line !~ '^\d' or split_part(address, ' ', 1) = split_part(line, ' ', 1))
      order by sim desc, address limit 4
    ) x;
  end if;

  select jsonb_agg(to_jsonb(c) order by c.name) into people
  from (
    select id, name, phone, email from public.buyer_contacts
    where user_id = desk and (name ilike '%' || esc_raw || '%' or email ilike '%' || esc_raw || '%'
      or (length(digits) >= 4 and digits = regexp_replace(raw, '[\s().+-]', '', 'g') and regexp_replace(coalesce(phone, ''), '\D', '', 'g') like '%' || digits || '%'))
    order by name limit 4
  ) c;

  return jsonb_build_object('houses', coalesce(houses, '[]'::jsonb), 'contacts', coalesce(people, '[]'::jsonb));
end;
$$;

revoke all on function public.desk_search(text, text) from public, anon;
grant execute on function public.desk_search(text, text) to authenticated;

-- House-number lookups on the shared sales table ("4720 %" and "04720 %") for address choices.
create index if not exists market_sales_street_prefix on public.market_sales (market, street text_pattern_ops);
