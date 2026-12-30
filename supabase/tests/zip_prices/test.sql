create function pg_temp.want(what text, got text, expected text) returns void language plpgsql as $$
begin
  if got is distinct from expected then raise exception 'FAIL %: got %, expected %', what, got, expected; end if;
  raise notice 'ok %', what;
end $$;
create temp table t as select m as j from jsonb_array_elements(zip_price_pages()) m;
create temp table c as select j, j->'zips'->0 as z from t where j->>'market' = 'cook';
select pg_temp.want('only listed places, in order', string_agg(j->>'market', ','), 'co-denver,cook') from t;
select pg_temp.want('a ZIP under 40 sales is not listed', jsonb_array_length(j->'zips')::text || (z->>'zip'), '160601') from c;
select pg_temp.want('old, family, lot and future sales left out', z->>'sales', '40') from c;
select pg_temp.want('median, rounded to $1,000', z->>'median', '121000') from c;
select pg_temp.want('the whole place counts its small ZIPs too', j->'all'->>'sales', '79') from c;
select pg_temp.want('7 small homes: counted, no price', z->'sizes'->0->>'n' || coalesce(z->'sizes'->0->>'median', ' none'), '7 none') from c;
select pg_temp.want('33 larger homes: priced', (z->'sizes'->1->>'n') || ' ' || (z->'sizes'->1->>'median' is not null)::text, '33 true') from c;
select pg_temp.want('company purchases', z->>'companies', '10') from c;
select pg_temp.want('price bands add up', (select sum(v::int)::text from jsonb_array_elements_text(z->'bands') v), '40') from c;
select pg_temp.want('year ends at the newest sale', (current_date - (j->>'to')::date)::text || ' ' || ((j->>'to')::date - (j->>'from')::date)::text, '61 364') from c;
select pg_temp.want('no buyers in the file: not said', coalesce(j->'zips'->0->>'companies', 'none'), 'none') from t where j->>'market' = 'co-denver';
select pg_temp.want('an impossible year built is dropped', coalesce(j->'zips'->0->>'built', 'none'), 'none') from t where j->>'market' = 'co-denver';
select pg_temp.want('no address leaves', (zip_price_pages()::text ~* 'sample|test st|address')::text, 'false');
select pg_temp.want('visitors read the saved rows only', concat_ws(',', has_function_privilege('anon', 'zip_price_pages()', 'execute'), has_function_privilege('anon', 'zip_price_compute(text)', 'execute'), has_function_privilege('anon', 'refresh_zip_prices()', 'execute'), has_table_privilege('anon', 'zip_price_cache', 'select')), 't,f,f,f');
