create function t(ok boolean, what text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAIL %', what; end if; raise notice 'ok %', what; end $$;
insert into leads(id,user_id,rehab,max_offer,fits_box) values
  ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000001',60000,0,false),
  ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-000000000001',60000,0,false),
  ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-000000000002',60000,0,false);
insert into deals(id,user_id,stage,rehab,max_offer) values
  ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-000000000001','lead',60000,0),
  ('00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-000000000001','under_contract',60000,0);
select set_config('t.uid','00000000-0000-0000-0000-000000000001',false);
select t(rescore_leads('[{"id":"00000000-0000-0000-0000-0000000000a1","rehab":45000,"max_offer":8000,"fits_box":true},{"id":"00000000-0000-0000-0000-0000000000a2","max_offer":5,"fits_box":true},{"id":"00000000-0000-0000-0000-0000000000a3","rehab":1,"max_offer":1,"fits_box":true}]')=2,'only the caller''s leads change');
select t((select rehab=45000 and max_offer=8000 from leads where id::text like '%a1'),'a lead''s repairs follow');
select t((select rehab=60000 and max_offer=5 from leads where id::text like '%a2'),'repairs stay when none are sent, as the live function does');
select t(rescore_deals('[{"id":"00000000-0000-0000-0000-0000000000b1","rehab":45000,"max_offer":8000,"buyer_price":18000},{"id":"00000000-0000-0000-0000-0000000000b2","rehab":1,"max_offer":1,"buyer_price":1}]')=1,'a deal under contract is left alone');
select t((select rehab=45000 and buyer_price=18000 from deals where id::text like '%b1'),'a deal''s repairs follow');
do $$ begin update deals set repair_bid=-1 where id::text like '%b1'; raise exception 'FAIL a bid can''t be negative'; exception when check_violation then raise notice 'ok a bid can''t be negative'; end $$;
-- a fitting lead with nothing to offer at a full gut still brings the agents back
delete from deals; delete from leads; delete from agent_jobs;
update profiles set scout_ran_at=now(), agents_ran_at=now(), brief_on=current_date;
create temp table before as select account_next_due('00000000-0000-0000-0000-000000000001'::uuid, now()+interval '1 minute') d;
insert into leads(user_id,zip,priced_at,fits_box,max_offer) values('00000000-0000-0000-0000-000000000001','48202',now(),true,0);
select t(account_next_due('00000000-0000-0000-0000-000000000001'::uuid, now()+interval '1 minute') <= now()+interval '1 minute','a house to see first is queued into Deals');
