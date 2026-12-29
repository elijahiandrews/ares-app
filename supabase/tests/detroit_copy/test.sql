create function pg_temp.ok(name text, pass boolean) returns void language plpgsql as $$ begin
  if pass then raise notice 'ok %', name; else raise exception 'FAIL %', name; end if; end $$;
do $$ declare c jsonb; r jsonb; begin
  perform pg_temp.ok('something to do on day one', dispatch_detroit_copy());
  perform pg_temp.ok('one call sent', (select count(*) = 1 from net.sent));
  c := detroit_copy_claim();
  perform pg_temp.ok('sales first', c->>'kind' = 'sales' and c->>'cursor' = '');
  c := detroit_copy_claim();
  perform pg_temp.ok('parcels beside it', c->>'kind' = 'parcels');
  perform pg_temp.ok('one worker each', detroit_copy_claim() is null and not dispatch_detroit_copy());
  perform detroit_copy_page('parcels', '[{"parcel_id":"1.","address":"10 TEST","zip":"48299","sqft":1000,"year_built":1920},{"parcel_id":"2.","address":"12 TEST","zip":"48299"}]', '1000');
  perform pg_temp.ok('cursor moves with the page', (select cursor = '1000' from detroit_copy where kind = 'parcels'));
  r := detroit_copy_finish('parcels', 100);
  perform pg_temp.ok('a short pass is not published', not (r->>'ok')::boolean and (select finished_at is null and cursor is null and error is not null from detroit_copy where kind = 'parcels') and (select count(*) = 2 from detroit_parcels));
  r := detroit_copy_finish('parcels', 2);
  perform pg_temp.ok('a full pass is', (r->>'ok')::boolean and (select finished_at is not null from detroit_copy where kind = 'parcels'));
  perform detroit_copy_page('sales', '[
    {"sale_id":1,"parcel_id":"1.","address":"10 TEST","sale_date":"2026-05-02","price":90000,"zip":"48299","lat":42.40,"lng":-83.10},
    {"sale_id":2,"parcel_id":"9.","address":"1 NEAR","sale_date":"2026-05-01","price":80000,"zip":"48298","lat":42.41,"lng":-83.10},
    {"sale_id":3,"parcel_id":"8.","address":"1 FAR","sale_date":"2026-05-01","price":70000,"zip":"48298","lat":42.42,"lng":-83.10},
    {"sale_id":4,"parcel_id":"2.","address":"12 TEST","sale_date":"2020-05-01","price":60000,"zip":"48299","lat":42.40,"lng":-83.10}]', '2026-05-01:4');
  r := detroit_sales_for('48299', '2025-01-01');
  perform pg_temp.ok('a ZIP since a date, with the house size', jsonb_array_length(r) = 1 and (r->0->>'sqft')::int = 1000 and (r->0->>'on_file')::boolean);
  r := detroit_sales_for('48299', '2025-01-01', 42.40, -83.10);
  perform pg_temp.ok('and within a mile across ZIP lines, no further', jsonb_array_length(r) = 2 and r->1->>'address' = '1 NEAR' and not (r->1->>'on_file')::boolean);
  perform detroit_copy_wait('sales', 0, null);
  update detroit_copy set leased_until = null where kind = 'sales';
  c := detroit_copy_claim();
  perform pg_temp.ok('the next run carries on', c->>'cursor' = '2026-05-01:4');
  update detroit_sales set seen_at = now() - interval '3 days' where sale_id = 4;
  r := detroit_copy_finish('sales', 3);
  perform pg_temp.ok('what the city dropped goes at the end of a full pass', (r->>'ok')::boolean and (select count(*) = 3 from detroit_sales));
  perform pg_temp.ok('nothing due right after', not dispatch_detroit_copy());
  update detroit_copy set finished_at = now() - interval '1 day';
  c := detroit_copy_claim();
  perform pg_temp.ok('sales nightly, parcels weekly', c->>'kind' = 'sales' and detroit_copy_claim() is null);
  perform pg_temp.ok('server only', not has_table_privilege('authenticated', 'detroit_parcels', 'select') and not has_table_privilege('anon', 'detroit_sales', 'select')
    and not has_function_privilege('authenticated', 'detroit_sales_for(text,date,double precision,double precision)', 'execute') and not has_function_privilege('anon', 'detroit_copy_claim()', 'execute'));
end $$;
