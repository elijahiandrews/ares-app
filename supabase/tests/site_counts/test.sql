insert into market_sales (market, sale_key, address, zip, sale_date, price, sqft, arms_length) values
  ('co-denver', '1', '100 Elm St', '80205', current_date - 30, 500000, 1000, true),
  ('co-denver', '2', '200 Elm St', '80205', current_date - 30, 500000, 1000, true),
  ('co-statewide', 'dup', '100 ELM STREET', '80205', current_date - 30, 500000, 1000, true),
  ('co-statewide', 'other house', '102 Elm St', '80205', current_date - 30, 500000, 1000, true),
  ('co-statewide', 'other day', '100 Elm St', '80205', current_date - 31, 500000, 1000, true),
  ('co-statewide', 'other price', '100 Elm St', '80205', current_date - 30, 500001, 1000, true),
  ('co-statewide', 'other zip', '100 Elm St', '80301', current_date - 30, 500000, 1000, true),
  ('co-statewide', 'no address', null, '80205', current_date - 30, 500000, 1000, true),
  ('pa-elsewhere', 'same facts', '100 Elm St', '80205', current_date - 30, 500000, 1000, true),
  ('cook', 'c', '1 Lake St', '60601', current_date - 40, 1500000, 2000, true),
  ('cook-suburbs', 's', '2 Oak St', '60201', current_date - 40, 1700000, 2000, true),
  ('cook', 'old', '9 Old St', '60601', current_date - 900, 1000000, 2000, true);
insert into market_deals (market, deal_key, sale_date, price, zip) values
  ('cook', 'in chicago file', current_date - 40, 1500000, ''),
  ('cook', 'in suburbs file', current_date - 40, 1700000, '60201'),
  ('cook', 'suburb price, other zip', current_date - 40, 1700000, '60093'),
  ('cook', 'only here', current_date - 40, 1900000, '60093'),
  ('oh-stark', 'same day and price as cook', current_date - 40, 1500000, '60601');
insert into market_parcels values ('fl-statewide', 'a'), ('mi-oakland', 'b');
insert into detroit_parcels values ('house', 1200), ('lot', 0), ('unknown', null);

create function pg_temp.want(what text, got text, expected text) returns void language plpgsql as $$
begin
  if got is distinct from expected then raise exception 'FAIL %: got %, expected %', what, got, expected; end if;
  raise notice 'ok %', what;
end $$;
select run_sales_analysis();
select pg_temp.want('Denver keeps its own', by_market->>'co-denver', '2') from sales_analysis_runs order by id desc limit 1;
select pg_temp.want('statewide drops only the repeat', by_market->>'co-statewide', '5') from sales_analysis_runs order by id desc limit 1;
select pg_temp.want('other markets untouched', (by_market->>'pa-elsewhere') || (by_market->>'oh-stark'), '11') from sales_analysis_runs order by id desc limit 1;
select pg_temp.want('Cook $1M+ drops both files'' repeats', by_market->>'cook-1m', '2') from sales_analysis_runs order by id desc limit 1;
select pg_temp.want('total', sales::text, '13') from sales_analysis_runs order by id desc limit 1;
select pg_temp.want('properties add Detroit houses, not lots', site_stats_compute()->>'properties', '3');
select pg_temp.want('sales24 is the last run', site_stats_compute()->>'sales24', '13');
select pg_temp.want('visitors can''t run either', (has_function_privilege('anon', 'run_sales_analysis()', 'execute') or has_function_privilege('anon', 'site_stats_compute()', 'execute'))::text, 'false');
