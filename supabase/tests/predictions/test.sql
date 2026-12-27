create function pg_temp.ok(what text, yes boolean) returns void language plpgsql as $$
begin if yes is true then raise notice 'ok %', what; else raise exception 'FAIL %', what; end if; end $$;
create function pg_temp.refused(what text, q text) returns void language plpgsql as $$
begin
  begin execute q; exception when insufficient_privilege then raise notice 'ok %', what; return; end;
  raise exception 'FAIL %', what;
end $$;
create function pg_temp.n(p text) returns bigint language sql as $$ select count(*) from predictions where parcel_id = p $$;

select pg_temp.ok('saved values are carried over once, a differing deal value too', (select count(*) = 3 and bool_and(method = 'before-ledger') from predictions));
select pg_temp.ok('a house value keeps the day it was priced', (select made_at::date = '2026-11-29' from predictions where parcel_id = 'A1.' and source = 'house'));

-- a new house value
insert into parcel_values values ('B1.', '9 Sample St', '48202', 150000, 180000, 8, null, now());
select pg_temp.ok('a new house value is saved', (select mid = 180000 and low = 150000 and high is null and method = 'v3' and zip = '48202' and basis = '{"comps": 8}' and grade_by > current_date + 700 from predictions where parcel_id = 'B1.'));
-- the way the agents function writes it
insert into parcel_values values ('B1.', '9 Sample St', '48202', 150000, 180000, 8, null, now()) on conflict (parcel_id) do update set low_arv = excluded.low_arv, high_arv = excluded.high_arv, priced_at = excluded.priced_at;
select pg_temp.ok('the same value again is not a second prediction', pg_temp.n('B1.') = 1);
insert into parcel_values values ('B1.', '9 Sample St', '48202', 160000, 190000, 8, null, now()) on conflict (parcel_id) do update set low_arv = excluded.low_arv, high_arv = excluded.high_arv, priced_at = excluded.priced_at;
select pg_temp.ok('a changed value is a new row and the old one stays', (select array_agg(mid order by id) = array[180000, 190000]::numeric[] from predictions where parcel_id = 'B1.'));
update app_config set value = 'v4' where key = 'value_method';
update parcel_values set priced_at = now() where parcel_id = 'B1.';
select pg_temp.ok('a new method is a new prediction, even with the same numbers', (select array_agg(method order by id) = array['v3', 'v3', 'v4'] from predictions where parcel_id = 'B1.'));
update parcel_values set low_arv = null, high_arv = null, note = 'gone' where parcel_id = 'B1.';
insert into parcel_values values ('B2.', '8 Sample St', '48202', null, null, null, 'no size', now());
select pg_temp.ok('a house that can''t be valued saves nothing', pg_temp.n('B1.') = 3 and pg_temp.n('B2.') = 0);

-- deals
set test.role = 'authenticated';
insert into deals (user_id, address, zip, arv_low, arv_high) values ('00000000-0000-0000-0000-000000000001', '4 Sample St', '48201', 1, 2);
select pg_temp.ok('a value a user typed is not a prediction', pg_temp.n('A4.') = 0);
set test.role = 'service_role';
update deals set arv_low = 80000, arv_high = 95000, answer = '{"valuation":{"lowArv":80000,"highArv":95000,"spread":1.4,"flipShare":0.5,"renovatedComps":[{"saleDate":"2026-09-01","address":"7 Sample St"},{"saleDate":"2026-10-02","address":"6 Sample St"}]}}' where address = '4 Sample St';
select pg_temp.ok('a value the agents put on a deal is saved with what it rests on',
  (select mid = 95000 and source = 'deal' and basis = '{"comps":2,"spread":1.4,"flipShare":0.5,"newestSale":"2026-10-02"}' from predictions where parcel_id = 'A4.'));
select pg_temp.ok('no address is stored', not exists (select 1 from predictions p where p::text ilike '%sample%'));
update deals set arv_low = 81000, arv_high = 96000 where address = '4 Sample St';
select pg_temp.ok('old comps are not credited to new numbers', (select basis = '{}' from predictions where parcel_id = 'A4.' order by id desc limit 1));
update deals set stage = 'dead' where address = '4 Sample St';
insert into deals (user_id, address, zip, arv_low, arv_high) values ('00000000-0000-0000-0000-000000000001', 'No Lead St', '48201', 5, 6);
select pg_temp.ok('other changes and houses with no parcel number save nothing', pg_temp.n('A4.') = 2 and not exists (select 1 from predictions where mid = 6));

-- a failure here never stops the agents
alter table predictions add constraint broken check (mid <> 77);
insert into parcel_values values ('B3.', '5 Sample St', '48202', 70, 77, 3, null, now());
update deals set arv_low = 70, arv_high = 77 where address = '4 Sample St';
select pg_temp.ok('a failed save never stops a valuation', exists (select 1 from parcel_values where parcel_id = 'B3.') and exists (select 1 from deals where arv_high = 77) and pg_temp.n('B3.') = 0);
alter table predictions drop constraint broken;

-- it can't be rewritten
select pg_temp.refused('a prediction can''t be edited', $$update predictions set mid = 1 where parcel_id = 'A1.'$$);
select pg_temp.refused('or backdated', $$update predictions set made_at = '2026-01-01' where parcel_id = 'A1.'$$);
select pg_temp.refused('or deleted', $$delete from predictions where parcel_id = 'A1.'$$);
select pg_temp.refused('or emptied', $$truncate predictions$$);
update predictions set actual = 125000, actual_on = '2027-02-01', actual_source = 'county sale', graded_at = now() where parcel_id = 'A3.';
select pg_temp.ok('a result can be filled in', (select actual = 125000 from predictions where parcel_id = 'A3.'));
select pg_temp.refused('but only once', $$update predictions set actual = 90000 where parcel_id = 'A3.'$$);

-- who can reach it
set role authenticated;
select pg_temp.refused('a signed-in user can''t read it', 'select * from predictions');
select pg_temp.refused('or save one', $$select save_resale_prediction('X', '', 1, 2, null, 'house')$$);
reset role;
set role service_role;
select pg_temp.ok('the server can read it', (select count(*) > 0 from predictions));
insert into parcel_values values ('B4.', '4 Sample Ct', '48202', 10000, 20000, 3, null, now());
select pg_temp.ok('and its values are saved', pg_temp.n('B4.') = 1);
reset role;

-- ---------- nationwide ----------
select pg_temp.ok('every place with prices and sizes joins by itself', (select array_agg(distinct market order by market) = array['cook', 'fl-statewide', 'ma-statewide', 'nj-statewide', 'ok-tulsa'] from prediction_areas));
select pg_temp.ok('a place without sizes, or whose terms rule it out, is left alone', not exists (select 1 from prediction_areas where market in ('co-statewide', 'nv-washoe')));
select pg_temp.ok('New Jersey goes town by town', (select array_agg(area order by area) = array['0101', '0202'] from prediction_areas where market = 'nj-statewide'));

update prediction_areas set due_at = now() + interval '1 day' where area <> '02301';
create temp table w as select prediction_work(2) j;
select pg_temp.ok('a batch is the area''s recent purchases, with its sales', (select j ->> 'market' = 'ma-statewide' and j ->> 'area' = '02301' and jsonb_array_length(j -> 'houses') = 2 and jsonb_array_length(j -> 'sales') = 5 from w));
select pg_temp.ok('no address or name goes with it', (select j::text not ilike '%sample%' from w));
select pg_temp.ok('its predictions are saved with the place and the purchase', (select save_home_predictions('ma-statewide', (select jsonb_agg(jsonb_build_object('parcel_id', h ->> 'p', 'bought', h ->> 'd', 'low', 180000, 'mid', 210000, 'basis', '{"comps":5}'::jsonb)) from w, jsonb_array_elements(j -> 'houses') h)) = 2));
select pg_temp.ok('each one can be graded for two years after the purchase', (select count(*) = 2 and bool_and(grade_by = after_sale + 730 and source = 'purchase' and method = 'v4') from predictions where market = 'ma-statewide'));
truncate w; insert into w select prediction_work(2);
select pg_temp.ok('the next batch carries on from there', (select j -> 'houses' -> 0 ->> 'p' = 'P0003' from w));
select prediction_work(2);
select pg_temp.ok('a finished area rests for a week', (select after_parcel = '' and due_at > now() + interval '6 days' from prediction_areas where area = '02301') and prediction_work(2) is null);
update prediction_areas set due_at = now() where area = '02301';
truncate w; insert into w select prediction_work(10);
select pg_temp.ok('and then only asks for what is missing', (select jsonb_array_length(j -> 'houses') = 3 from w));
select pg_temp.ok('the same purchase is never predicted twice', save_home_predictions('ma-statewide', '[{"parcel_id":"P0001","bought":"2000-01-01","low":1,"mid":2}]') = 1 and save_home_predictions('ma-statewide', '[{"parcel_id":"P0001","bought":"2000-01-01","low":3,"mid":4}]') = 0);
select pg_temp.ok('the same parcel number in another county is another house', save_home_predictions('ok-tulsa', '[{"parcel_id":"P0001","bought":"2000-01-01","low":1,"mid":2}]') = 1);
update prediction_areas set due_at = now() where area = '33601';
truncate w; insert into w select prediction_work(10);
select pg_temp.ok('Florida predicts houses, not condos', (select jsonb_array_length(j -> 'houses') = 2 and (j ->> 'same_kind')::boolean from w));
update prediction_areas set due_at = now() where area = '60620';
truncate w; insert into w select prediction_work(10);
select pg_temp.ok('sales just across a ZIP line count, far ones don''t', (select jsonb_array_length(j -> 'sales') = 4 from w));

insert into market_sales_loads values ('va-new', '2026-10-01');
select fake('va-new', '23690', 3, 1100);
select refresh_prediction_areas();
select pg_temp.ok('a newly loaded place joins the next day', exists (select 1 from prediction_areas where market = 'va-new' and area = '23690'));

select pg_temp.ok('one job each, after running the migration twice', (select count(*) = 4 and count(distinct jobname) = 4 from cron.job));
do $$ begin execute (select command from cron.job where jobname = 'predict-homes'); end $$;
select pg_temp.ok('the job calls when an area is due', (select count(*) = 1 from net.calls));
update prediction_areas set due_at = now() + interval '1 day';
do $$ begin execute (select command from cron.job where jobname = 'predict-homes'); end $$;
select pg_temp.ok('and not when none is', (select count(*) = 1 from net.calls));

set role authenticated;
select pg_temp.refused('a signed-in user can''t ask for work', 'select prediction_work(1)');
select pg_temp.refused('or save predictions', $$select save_home_predictions('x', '[]')$$);
select pg_temp.refused('or see the places', 'select * from prediction_areas');
reset role;
set role service_role;
select prediction_work(1);
select pg_temp.ok('the server can', save_home_predictions('va-new', '[{"parcel_id":"Q1","bought":"2026-10-01","low":1,"mid":2}]') = 1);
reset role;
