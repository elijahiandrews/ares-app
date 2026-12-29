-- Grading (0076). Made-up houses in one market; runs after test.sql in the same database.
create function pg_temp.ok(what text, yes boolean) returns void language plpgsql as $$
begin if yes is true then raise notice 'ok %', what; else raise exception 'FAIL %', what; end if; end $$;
create function pg_temp.refused(what text, q text) returns void language plpgsql as $$
begin
  begin execute q; exception when insufficient_privilege then raise notice 'ok %', what; return; end;
  raise exception 'FAIL %', what;
end $$;
-- a purchase `bought` days ago, predicted to resell for 200,000 (low 160,000)
create function pg_temp.pred(p text, bought int, paid numeric default 100000, m text default 'ct-statewide', at timestamptz default now() - interval '1 day') returns void language sql as $$
  insert into predictions (kind, market, parcel_id, after_sale, low, mid, method, basis, source, grade_by, made_at)
  values ('resale_price', m, p, current_date - bought, 160000, 200000, 'v3', jsonb_build_object('paid', paid), 'purchase', current_date - bought + 730, at) $$;
create function pg_temp.sold(p text, ago int, pr numeric, arms boolean default true, m text default 'ct-statewide', loaded timestamptz default now()) returns void language sql as $$
  insert into market_sales (market, sale_key, parcel_id, address, street, zip, sale_date, price, sqft, arms_length, loaded_at)
  values (m, p || ago || pr, p, 'x', 'x', '06001', current_date - ago, pr, 1000, arms, loaded) $$;
create function pg_temp.got(p text, m text default 'ct-statewide') returns predictions language sql as $$ select x from predictions x where parcel_id = p and market = m order by id desc limit 1 $$;
insert into prediction_markets (market) values ('ct-statewide') on conflict do nothing;

select pg_temp.pred('FLIP', 300), pg_temp.sold('FLIP', 300, 100000), pg_temp.sold('FLIP', 20, 210000), pg_temp.sold('FLIP', 5, 500000);
select pg_temp.pred('PLAIN', 300), pg_temp.sold('PLAIN', 20, 120000);
select pg_temp.pred('FAMILY', 300), pg_temp.sold('FAMILY', 20, 210000, false);
select pg_temp.pred('SOON', 60), pg_temp.sold('SOON', 20, 210000);
select pg_temp.pred('TWICE', 300), pg_temp.sold('TWICE', 20, 100000);
select pg_temp.pred('LATE', 740), pg_temp.sold('LATE', 1, 210000);
select pg_temp.pred('KNOWN', 300), pg_temp.sold('KNOWN', 20, 210000, true, 'ct-statewide', now() - interval '9 days');
select pg_temp.pred('OTHER', 300), pg_temp.sold('OTHER', 20, 210000, true, 'md-statewide');
select pg_temp.pred('NONE', 300);
select pg_temp.ok('two of nine have a sale that counts', grade_predictions('ct-statewide') = 2);
select pg_temp.ok('the first market sale after the purchase is the result', (select actual = 210000 and actual_on = current_date - 20 and actual_source = 'market_sales' and graded_at is not null from pg_temp.got('FLIP')));
select pg_temp.ok('bought and resold for 1.6x with a real gain is a fixed-up sale', (select outcome = '{"flip":true,"paid":100000,"days":280}' from pg_temp.got('FLIP')));
select pg_temp.ok('a small gain is not', (select outcome = '{"flip":false,"paid":100000,"days":280}' from pg_temp.got('PLAIN')));
select pg_temp.ok('the prediction itself is unchanged', (select low = 160000 and mid = 200000 from pg_temp.got('FLIP')));
select pg_temp.ok('a family transfer, a resale inside 60 days, a repeated deed, one past the date, one already held, or another county''s house grades nothing',
  not exists (select 1 from predictions where parcel_id in ('FAMILY', 'SOON', 'TWICE', 'LATE', 'KNOWN', 'OTHER', 'NONE') and graded_at is not null));
select pg_temp.ok('running it again changes nothing', grade_predictions('ct-statewide') = 0);
select pg_temp.refused('a result can''t be redone', $$update predictions set outcome = '{}' where parcel_id = 'FLIP'$$);
select pg_temp.refused('nor the prediction', $$update predictions set mid = 210000 where parcel_id = 'NONE'$$);

-- the agents' own values, wherever they are
select pg_temp.ok('ZIPs name the market that grades them', prediction_market('48201') = 'detroit' and prediction_market('33601') = 'fl-statewide' and prediction_market('07030') = 'nj-statewide' and prediction_market('06390') = 'ct-statewide' and prediction_market('60620') = 'cook' and prediction_market('23692') = 'va-york' and prediction_market('30318') = 'ga-fulton' and prediction_market('30307') = '' and prediction_market('75001') = '' and prediction_market('') = '' and prediction_market(null) = '');
update app_config set value = 'v3' where key = 'value_method';
insert into parcel_values values ('AG1', 'x', '06001', 150000, 190000, 5, null, now());
select pg_temp.ok('a value outside Detroit is saved under its own market', (select market = 'ct-statewide' and after_sale is null from pg_temp.got('AG1')));
select save_resale_prediction('AG1', '21201', 150000, 190000, null, 'house');
select pg_temp.ok('the same parcel number in another state is its own prediction', (select count(*) = 2 from predictions where parcel_id = 'AG1'));
select pg_temp.sold('AG1', 200, 90000), pg_temp.sold('AG1', 0, 200000);
select grade_predictions('ct-statewide');
select pg_temp.ok('a sale on the day of the prediction doesn''t grade an agent''s value', (select graded_at is null from pg_temp.got('AG1')));
insert into predictions (kind, market, parcel_id, zip, low, mid, method, source, grade_by, made_at) values ('resale_price', '', 'AG2', '06001', 150000, 190000, 'v3', 'house', current_date + 700, now() - interval '30 days');
select pg_temp.sold('AG2', 200, 90000), pg_temp.sold('AG2', 40, 95000), pg_temp.sold('AG2', 3, 200000);
select grade_predictions('ct-statewide');
select pg_temp.ok('one after it does, with the purchase found in the sales', (select actual = 200000 and outcome = '{"flip":true,"paid":90000,"days":197}' from pg_temp.got('AG2', '')));

-- Detroit, from the city's own sales
select pg_temp.ok('Detroit is graded from the sales handed in', grade_predictions('detroit', jsonb_build_array(
  jsonb_build_object('p', 'A1.', 'd', current_date - 300, 'pr', 40000, 'a', true), jsonb_build_object('p', 'A1.', 'd', current_date, 'pr', 118000, 'a', true),
  jsonb_build_object('p', 'NOBODY', 'd', current_date, 'pr', 118000, 'a', true))) >= 1);
select pg_temp.ok('with where the result came from', (select actual = 118000 and actual_source = 'county feed' and (outcome ->> 'flip')::boolean from predictions where parcel_id = 'A1.' and source = 'house' limit 1));

-- the whole run and the score
select pg_temp.pred('BAD', 300, 100000, 'ct-statewide'), pg_temp.sold('BAD', 20, 210000);
create function pg_temp.broken() returns trigger language plpgsql as $$ begin raise exception 'broken place'; end $$;
create trigger broken before update on predictions for each row when (new.market = 'md-statewide') execute function pg_temp.broken();
select pg_temp.pred('MD1', 300, 100000, 'md-statewide'), pg_temp.sold('MD1', 20, 210000, true, 'md-statewide');
insert into prediction_markets (market) values ('md-statewide') on conflict do nothing;
select pg_temp.ok('one place failing doesn''t stop the rest', grade_all_predictions() >= 1 and (select graded_at is not null from pg_temp.got('BAD')));
select pg_temp.ok('and it is on the record', exists (select 1 from prediction_grade_runs where market = 'md-statewide' and error like '%broken place%') and exists (select 1 from prediction_grade_runs where market = 'ct-statewide' and graded > 0));
drop trigger broken on predictions;
select pg_temp.pred('S' || i, 300, 100000, 'ma-statewide'), pg_temp.sold('S' || i, 20, 160000 + i * 2000, true, 'ma-statewide') from generate_series(1, 30) i;
select pg_temp.pred('S1', 299, 100000, 'ma-statewide', now() - interval '1 hour');   -- the same house twice
select grade_predictions('ma-statewide');
select pg_temp.ok('the score counts a house once, and says when there is enough', (select graded = 30 and enough and median_miss between 0.03 and 0.13 and low_over_15 = 0 and within_20 >= within_10 from prediction_scores where market = 'ma-statewide' and sold_as = 'fixed up'));
select pg_temp.ok('under 30 is not enough', (select not enough from prediction_scores where market = 'ct-statewide' and method = 'v3' and sold_as = 'fixed up'));

set role authenticated;
select pg_temp.refused('a signed-in user can''t see the scores', 'select * from prediction_scores');
select pg_temp.refused('or grade', $$select grade_predictions('cook')$$);
select pg_temp.refused('or see the runs', 'select * from prediction_grade_runs');
reset role;
set role service_role;
select pg_temp.ok('the server can do all three', (select count(*) > 0 from prediction_scores) and grade_predictions('cook') = 0 and (select count(*) > 0 from prediction_grade_runs));
reset role;
