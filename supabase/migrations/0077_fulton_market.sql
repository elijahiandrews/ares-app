-- Fulton County, GA is a graded place since 2026-12-28 (engine `AUTO_MARKETS`): a value the agents work out there is filed
-- under it in the prediction ledger. Same function as 0076 with one line added; the ZIPs are engine `FULTON_ZIPS`.
create or replace function public.prediction_market(p_zip text) returns text
language sql immutable set search_path = public as $$
  select case
    when p_zip !~ '^[0-9]{5}$' or p_zip is null then ''
    when p_zip like '482%' then 'detroit'
    when p_zip like '606%' then 'cook'
    when p_zip like '191%' then 'philadelphia'
    when left(p_zip, 3) in ('440', '441') then 'cuyahoga'
    when p_zip in ('23690', '23692', '23693', '23696', '23185', '23188') then 'va-york'
    when p_zip in ('30004', '30005', '30009', '30022', '30075', '30076', '30097', '30213', '30268', '30291', '30296', '30305', '30308', '30309', '30310', '30311', '30312', '30314', '30315', '30318', '30327', '30328', '30331', '30337', '30342', '30344', '30349', '30350', '30354') then 'ga-fulton'
    when left(p_zip, 3) between '320' and '349' then 'fl-statewide'
    when left(p_zip, 3) between '206' and '219' then 'md-statewide'
    when left(p_zip, 3) between '070' and '089' then 'nj-statewide'
    when left(p_zip, 3) between '060' and '069' then 'ct-statewide'
    else '' end $$;
