-- Deal edge bench (Jan 1, 2027): do three picks a week beat what companies bought? Totals only: no address or name.
-- Read only: everything is a temp table dropped at the end. Takes a minute or two; run it off-peak.
-- Pool: houses companies bought, Aug 2025 to Feb/Mar 2026, ranked each week from sales BEFORE each purchase.
-- Result: recorded resale 30 to 270 days later, minus the price paid. No resale counts as 0. Before repairs and costs.
-- Benchmark: Detroit, buyers with 5+ purchases in the file (the whole file, so it favors them); elsewhere, every other company buy.
-- Weeks before Dec 2025 chose the rule; weeks from Dec 2025 test it.
begin;
set local statement_timeout = '118s';
create temp table s on commit drop as select m,pid,d,p,sf,lat,lng,bk,biz from (
 select 'detroit'::text m, s.parcel_id pid, s.sale_date d, s.price::float p, p.sqft::float sf, coalesce(s.lat,p.lat) lat, coalesce(s.lng,p.lng) lng, regexp_replace(upper(coalesce(s.buyer,'')),'[^A-Z0-9]','','g') bk,
  s.buyer ~* '\m(LLC|L\.L\.C|INC|CORP|LTD|LP|COMPANY|PROPERTIES|HOLDINGS|INVESTMENTS?|GROUP|CAPITAL|HOMES|REALTY|VENTURES|ENTERPRISES?|PARTNERS)\M' biz, count(*) over (partition by s.sale_date, s.price, s.buyer) dup
 from detroit_sales s join detroit_parcels p using(parcel_id) where s.terms like '03-%' and s.class='RESIDENTIAL' and s.price>=10000 and p.sqft between 500 and 5000
 union all select market, parcel_id, sale_date, price::float, sqft::float, lat, lng, null, buyer_business, case when count(*) over (partition by market,sale_date,price)<=2 then 1 else 2 end from market_sales where market in ('cook','philadelphia') and arms_length and price>=10000 and sqft between 500 and 5000 and lat is not null and sale_date>='2024-10-01') z where dup=1 and lat is not null;
create index on s(m,lat,lng); create index on s(m,pid,d); analyze s;
create temp table f on commit drop as select b.m,b.lat,b.lng,b.d bd,r.d rd,r.p-b.p g from s b left join lateral (select d,p from s x where x.m=b.m and x.pid=b.pid and x.d between b.d+30 and b.d+270 order by d limit 1) r on true where b.biz;
create index on f(m,lat,lng); analyze f;
create temp table v on commit drop as
 with ex as (select bk, count(*) n from s where m='detroit' and biz group by 1)
 select po.*, coalesce(ex.n,0) bn, c.val, c.spread, c.nc, r.rp, h.nf, h.nb, e.ep, e.ne from s po left join ex on ex.bk=po.bk and po.m='detroit'
 left join lateral (select percentile_cont(.7) within group (order by adj)*po.sf val, percentile_cont(.75) within group (order by adj)/percentile_cont(.25) within group (order by adj) spread, count(*) nc from
   (select x.p/x.sf*power(x.sf/po.sf,.4) adj from s x where x.m=po.m and x.lat between po.lat-.0145 and po.lat+.0145 and x.lng between po.lng-.0195 and po.lng+.0195 and not x.biz and x.d<po.d and x.d>=po.d-365 and x.pid<>po.pid and x.sf between po.sf*.6 and po.sf*1.6 order by power(x.lat-po.lat,2)+power((x.lng-po.lng)*.74,2) limit 20) q) c on true
 left join lateral (select percentile_cont(.5) within group (order by adj)*po.sf ep, count(*) ne from
   (select x.p/x.sf*power(x.sf/po.sf,.4) adj from s x where x.m=po.m and x.lat between po.lat-.0145 and po.lat+.0145 and x.lng between po.lng-.0195 and po.lng+.0195 and x.biz and x.d<po.d and x.d>=po.d-365 and x.pid<>po.pid order by power(x.lat-po.lat,2)+power((x.lng-po.lng)*.74,2) limit 8) q) e on true
 left join lateral (select x.p rp from s x where x.m=po.m and x.pid=po.pid and x.d between po.d+30 and po.d+270 order by x.d limit 1) r on true
 left join lateral (select count(*) nb, count(*) filter (where f.rd<po.d and f.g>=30000) nf from f where f.m=po.m and f.lat between po.lat-.0145 and po.lat+.0145 and f.lng between po.lng-.0195 and po.lng+.0195 and f.bd<po.d-90) h on true
 where po.biz and po.d between '2025-08-01' and case when po.m='philadelphia' then date '2026-02-19' when po.m='cook' then date '2026-02-27' else date '2026-03-28' end;
with w as (select *, date_trunc('week',d) wk, .7*val-60*sf mao, (val-p-40*sf)/(p+40*sf) ret, (val-ep-40*sf)/(ep+40*sf) eret, (nf+1.0)/(nb+10.0) fr, (spread<=case when m='detroit' then 2.2 else 1.6 end)::int ok, coalesce(rp-p,0) gain from v where nc>=8),
r as (select *, row_number() over (partition by m,wk order by mao desc) r_now, row_number() over (partition by m,wk order by ok desc, greatest(ret,0)*fr desc) r_edge, row_number() over (partition by m,wk order by (ok=1 and ne>=5)::int desc, greatest(eret,0)*fr desc) r_est from w),
g as (select 'benchmark' k,* from r where r_edge>3 and (m<>'detroit' or bn>=5) union all select 'highest max offer',* from r where r_now<=3
 union all select 'deal edge, real price',* from r where r_edge<=3
 union all select 'deal edge, price estimated from nearby company purchases',* from r where r_est<=3)
select m, case when wk<'2025-12-01' then 'chosen on' else 'tested on' end part, k, count(*) houses, count(rp) resold, round((100*sum(gain)/sum(p))::numeric,1) gain_per_100_paid, round(avg(gain)) avg_gain from g group by 1,2,3 order by 1,2,3;
commit; -- drops the temp tables; nothing else was written
