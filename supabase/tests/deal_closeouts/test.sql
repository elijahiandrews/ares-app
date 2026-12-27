create function pg_temp.ok(c boolean, what text) returns void language plpgsql as $$ begin if c then raise notice 'ok  %', what; else raise exception 'FAIL %', what; end if; end $$;
create function pg_temp.fails(q text, want text, what text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then perform pg_temp.ok(sqlerrm ~ want, what || ' [' || sqlerrm || ']'); return; end;
  raise exception 'FAIL % (it was allowed)', what;
end $$;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into public.deals (id, user_id, stage, next_step, arv_low, arv_high, rehab, rehab_level, max_offer, offer_price, contract_price)
select ('10000000-0000-0000-0000-00000000000' || n)::uuid, '00000000-0000-0000-0000-00000000000a', s, 'x', 200000, 220000, 50000, 'heavy', 90000, o, c
from (values (1, 'offer_sent', 80000, null), (2, 'at_title', 80000, 82000), (3, 'closed', 80000, null), (4, 'lead', null, null), (5, 'dead', 70000, null), (6, 'closed', 80000, 82000)) v(n, s, o, c);
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';

select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000001')$$, 'pick a reason', 'a refused offer needs a reason');
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000001', 'rude')$$, 'check constraint', 'only listed reasons');
reset role;
select pg_temp.ok((select stage = 'offer_sent' from deals where id::text like '%1'), 'a refused save changes nothing');
set role authenticated;
select pg_temp.ok(save_closeout('10000000-0000-0000-0000-000000000001', 'price', 'medium', 110000) = 'refused', 'offer sent -> refused');
select pg_temp.ok((select reason = 'price' and condition = 'medium' and seller_price = 110000 and offer_price = 80000 and max_offer = 90000 and est_value_low = 200000 and paid is null from deal_closeouts where deal_id::text like '%1'), 'keeps the offer and the figures behind it');
reset role;
select pg_temp.ok((select stage = 'dead' and next_step is null from deals where id::text like '%1'), 'the deal is dead');
select pg_temp.ok((select count(*) = 1 from deal_events where kind = 'outcome' and body = 'Offer didn''t work out: price too low · they wanted $110,000'), 'the log says why');
-- repriced later, then corrected: first figures stay, the reason changes
update deals set max_offer = 1, offer_price = 2 where id::text like '%1';
set role authenticated;
select save_closeout('10000000-0000-0000-0000-000000000001', 'no_answer');
select pg_temp.ok((select reason = 'no_answer' and offer_price = 80000 and max_offer = 90000 and seller_price is null and condition = 'medium' from deal_closeouts where deal_id::text like '%1'), 'a correction keeps the first figures');
-- reopened, accepted, closed: both endings on file
reset role;
update deals set stage = 'closed', contract_price = 95000 where id::text like '%1';
set role authenticated;
select pg_temp.ok(save_closeout('10000000-0000-0000-0000-000000000001', 'price', 'heavy', 5, null, 61000, 240000) = 'closed', 'reopened and closed');
select pg_temp.ok((select count(*) = 2 from deal_closeouts where deal_id::text like '%1'), 'the refusal stays on file');
select pg_temp.ok((select reason is null and seller_price is null and paid = 95000 and repairs = 61000 and resale = 240000 from deal_closeouts where deal_id::text like '%1' and ended = 'closed'), 'a closed deal has results, not a reason');

select pg_temp.ok(save_closeout('10000000-0000-0000-0000-000000000002', 'title') = 'fell_through', 'at title -> fell through');
select pg_temp.ok(save_closeout('10000000-0000-0000-0000-000000000005', 'not_selling') = 'refused', 'a deal already dead can say why');
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000004', 'price')$$, 'no offer', 'a lead has nothing to record');

-- closed: the track record still fills, and condition alone is enough
select save_closeout('10000000-0000-0000-0000-000000000003', p_condition => 'light');
reset role;
select pg_temp.ok((select count(*) = 0 from account_calibration where deal_id::text like '%3'), 'condition alone writes no track record');
set role authenticated;
select save_closeout('10000000-0000-0000-0000-000000000003', p_paid => 75000, p_repairs => 60000, p_resale => 230000);
select pg_temp.ok((select condition = 'light' and paid = 75000 and repairs = 60000 and resale = 230000 from deal_closeouts where deal_id::text like '%3'), 'results add to what was saved');
reset role;
select pg_temp.ok((select count(*) = 2 from account_calibration where deal_id::text like '%3'), 'repairs and resale reach the track record');
select pg_temp.ok((select contract_price = 75000 from deals where id::text like '%3'), 'the price paid is kept on the deal');
set role authenticated;
select save_closeout('10000000-0000-0000-0000-000000000006', p_repairs => 0);
select pg_temp.ok((select repairs = 0 from deal_closeouts where deal_id::text like '%6'), 'no repairs is a real answer');
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000006', p_repairs => 5, p_closed => current_date + 9)$$, 'future', 'no future closing date');
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000006', p_paid => -5)$$, 'check constraint', 'no negative price');

-- who may do what
select pg_temp.fails($$insert into deal_closeouts (deal_id, user_id, ended) values ('10000000-0000-0000-0000-000000000004', auth.uid(), 'closed')$$, 'permission denied', 'no direct insert');
select pg_temp.fails($$update deal_closeouts set reason = 'other'$$, 'permission denied', 'no direct update');
set test.viewer = 'yes';
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000006', p_repairs => 5)$$, 'Viewers', 'a viewer can not save');
delete from deal_closeouts;
select pg_temp.ok((select count(*) = 6 from deal_closeouts), 'a viewer can not reset');
set test.viewer = '';
set test.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.ok((select count(*) = 0 from deal_closeouts), 'another desk sees nothing');
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000006', p_repairs => 5)$$, 'not your deal', 'another desk can not save');
delete from deal_closeouts;
set test.uid = '';
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000006', p_repairs => 5)$$, 'not your deal', 'nobody signed in can not save');
set role anon;
select pg_temp.fails($$select save_closeout('10000000-0000-0000-0000-000000000006')$$, 'permission denied', 'signed-out callers are refused');
select pg_temp.fails($$select * from deal_closeouts$$, 'permission denied', 'signed-out readers are refused');
set role authenticated;
set test.uid = '00000000-0000-0000-0000-00000000000a';
select pg_temp.ok((select count(*) = 6 from deal_closeouts), 'the other desk deleted nothing');
delete from deal_closeouts;
select pg_temp.ok((select count(*) = 0 from deal_closeouts), 'the desk can reset its own');
