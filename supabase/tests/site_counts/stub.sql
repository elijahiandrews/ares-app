create table public.market_sales (market text, sale_key text, address text, zip text, sale_date date, price numeric, sqft numeric, arms_length boolean, primary key (market, sale_key));
create table public.market_deals (market text, deal_key text, sale_date date, price numeric, zip text, data jsonb default '{}', primary key (market, deal_key));
create table public.market_parcels (market text, parcel_id text);
create table public.detroit_parcels (parcel_id text primary key, sqft int);
create table public.market_buyers (active boolean);
