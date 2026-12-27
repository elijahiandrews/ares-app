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
