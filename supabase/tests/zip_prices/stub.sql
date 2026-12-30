create table public.market_sales (market text, sale_key text, address text, zip text, sale_date date, price numeric, sqft numeric, arms_length boolean, buyer_business boolean, facts jsonb, primary key (market, sale_key));
-- Chicago 60601: 40 homes at $101,000 to $140,000, the newest 60 days ago; every fourth bought by a company
insert into market_sales select 'cook', 'a' || i, i || ' Sample St', '60601', current_date - 60 - i, 100000 + i * 1000, case when i <= 7 then 900 else 1200 end, true, i % 4 = 0, '{"yearBuilt":1950}' from generate_series(1, 40) i;
insert into market_sales select 'cook', 'few' || i, i || ' Test St', '60602', current_date - 61, 900000, 1000, true, false, '{}' from generate_series(1, 39) i;
-- none of these may count: a year too old, not a market price, no ZIP, a vacant lot, a date in the future
insert into market_sales values
  ('cook', 'old', '1 Old St', '60601', current_date - 61 - 365, 9000000, 1000, true, false, '{}'),
  ('cook', 'family', '2 Family St', '60601', current_date - 70, 9000000, 1000, false, false, '{}'),
  ('cook', 'nozip', '3 Blank St', '', current_date - 70, 9000000, 1000, true, false, '{}'),
  ('cook', 'lot', '4 Lot St', '60601', current_date - 70, 9000000, 1000, true, false, '{"style":"VACANT LAND"}'),
  ('cook', 'future', '5 Typo St', '60601', current_date + 30, 9000000, 1000, true, false, '{}');
insert into market_sales select 'co-denver', 'd' || i, i || ' Sample St', '80205', current_date - i, 500000, 1000, true, false, '{"yearBuilt":100}' from generate_series(1, 45) i;
insert into market_sales select 'nj-statewide', 'n' || i, i || ' Sample St', '07001', current_date - i, 500000, 1000, true, false, '{}' from generate_series(1, 45) i;
