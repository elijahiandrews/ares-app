-- The Buy box screen re-checks every priced lead with the shared engine math, then saves the results in one call.
-- Runs as the signed-in user (row-level security applies) and only touches their own leads.
create or replace function public.rescore_leads(rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  with r as (
    select * from jsonb_to_recordset(rows) as x(id uuid, max_offer integer, fits_box boolean, price_note text)
  )
  update public.leads l
     set max_offer = r.max_offer, fits_box = r.fits_box, price_note = r.price_note
    from r
   where l.id = r.id and l.user_id = auth.uid();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.rescore_leads(jsonb) from public, anon;
grant execute on function public.rescore_leads(jsonb) to authenticated;
