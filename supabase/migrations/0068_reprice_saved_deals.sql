-- Saved deals' max offers follow the desk's buy box (engine repriceSaved.ts, tested; this is the same arithmetic).
-- rescore_deals: the write half of `lookup` box_rescore for deals, beside rescore_leads (0014). Runs as the caller.
create or replace function public.rescore_deals(rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  with r as (
    select * from jsonb_to_recordset(rows) as x(id uuid, max_offer integer, buyer_price integer)
  )
  update public.deals d
     set max_offer = r.max_offer, buyer_price = r.buyer_price
    from r
   where d.id = r.id and d.user_id = auth.uid() and d.stage in ('lead', 'analyzing', 'offer_sent');
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.rescore_deals(jsonb) from public, anon;
grant execute on function public.rescore_deals(jsonb) to authenticated;

-- One time: early-stage deals priced before the profit target was removed (Dec 7), or in another mode, get today's formula.
-- A max offer the user approved after the last repairs change is left alone. Old values are kept (server only).
create table if not exists public.deal_reprice_0068 (
  deal_id uuid primary key references public.deals(id) on delete cascade,
  old_max_offer integer,
  old_buyer_price integer,
  new_max_offer integer not null,
  repriced_at timestamptz not null default now()
);
alter table public.deal_reprice_0068 enable row level security;
revoke all on public.deal_reprice_0068 from anon, authenticated;

with base as (
  select d.id, d.max_offer, d.buyer_price, p.mode,
         case when p.mode = 'wholesaler' then greatest(0, coalesce(p.min_fee, 10000)) else 0 end as fee,
         case when p.mode = 'homebuyer' then
           case when coalesce(p.max_budget, 0) > 0 and p.max_budget < greatest(0, floor((d.arv_low - coalesce(d.rehab, 0)) / 100.0) * 100)
                then floor(p.max_budget / 100.0) * 100
                else greatest(0, floor((d.arv_low - coalesce(d.rehab, 0)) / 100.0) * 100) end
         else
           greatest(0, floor((floor(round(d.arv_low * coalesce(nullif(p.buyer_percent_of_arv, 0), 0.7), 2) / 100) * 100
             - coalesce(d.rehab, 0) - case when p.mode = 'wholesaler' then greatest(0, coalesce(p.min_fee, 10000)) else 0 end) / 100.0) * 100)
         end::integer as want
    from public.deals d
    join public.profiles p on p.id = d.user_id
   where d.stage in ('lead', 'analyzing', 'offer_sent') and d.arv_low is not null
), todo as (
  select b.* from base b
   where b.want is distinct from b.max_offer
     and not exists (
       select 1 from public.deal_events a
        where a.deal_id = b.id and a.kind = 'offer'
          and (a.body like 'Max offer approved%' or a.body like 'Offer range approved%')
          and not exists (select 1 from public.deal_events r where r.deal_id = b.id and r.body like 'Repairs set to%' and r.created_at >= a.created_at))
), kept as (
  insert into public.deal_reprice_0068 (deal_id, old_max_offer, old_buyer_price, new_max_offer)
  select id, max_offer, buyer_price, want from todo
  on conflict (deal_id) do nothing
)
update public.deals d set max_offer = t.want, buyer_price = t.want + t.fee from todo t where d.id = t.id;
