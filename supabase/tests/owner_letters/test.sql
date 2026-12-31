create function pg_temp.ok(what text, yes boolean) returns void language plpgsql as $$ begin if yes then raise notice 'ok %', what; else raise exception 'FAIL %', what; end if; end $$;
\set me '11111111-1111-1111-1111-111111111111'
\set other '22222222-2222-2222-2222-222222222222'
insert into leads(user_id, parcel_id, address, zip, owner, owner_mailing, max_offer, fits_box, market, status) values
 (:'me','p1','1 TEST ST','12345','SAMPLE, PAT','9 EXAMPLE AVE, TESTVILLE, MI, 48299',50000,true,'off','new'),
 (:'me','p2','2 TEST ST','12345','SAMPLE, PAT','9 EXAMPLE AVE, TESTVILLE, MI, 48299',10000,true,'off','new'),
 (:'me','p3','3 TEST ST','12345','OTHER, KIM','PO BOX 5, TESTVILLE, FL 33000',40000,true,'off','deal'),
 (:'me','p4','4 TEST ST','12345','NOZIP, LEE','4 EXAMPLE AVE, TESTVILLE, MI',90000,true,'off','new'),
 (:'me','p5','5 TEST ST','12345','NOFIT, LEE','5 EXAMPLE AVE, TESTVILLE, MI, 48299',90000,false,'off','new'),
 (:'me','p6','6 TEST ST','12345','OFFERED, LEE','6 EXAMPLE AVE, TESTVILLE, MI, 48299',90000,true,'off','new'),
 (:'me','p7','7 TEST ST','12345','STOPPED, LEE','7 EXAMPLE AVE, TESTVILLE, MI, 48299',90000,true,'off','new'),
 (:'me','p8','8 TEST ST','12345','HIDDEN, LEE','8 EXAMPLE AVE, TESTVILLE, MI, 48299',90000,true,'off','dismissed'),
 (:'other','p1','1 TEST ST','12345','SAMPLE, PAT','9 EXAMPLE AVE, TESTVILLE, MI, 48299',50000,true,'off','new');
insert into deals(user_id, address, zip, stage) values (:'me','3 Test St','12345','lead'),(:'me','6 TEST ST','12345','offer_sent'),(:'me','7 TEST ST','12345','lead');
insert into deal_events(user_id, deal_id, kind, body) select user_id, id, 'note', 'Seller email sequence stopped: the owner replied' from deals where address = '7 TEST ST';
grant all on all functions in schema pg_temp to public;
set role authenticated; select set_config('test.desk', :'me', false);
select pg_temp.ok('two owners are due, best first, with every house of theirs', (select j->>'owners' = '2' and jsonb_path_query_array(j, '$.rows[*].address') = '["1 TEST ST","2 TEST ST","3 TEST ST"]' from letters_due(25) j));
select pg_temp.ok('the count is owners, not houses', (select jsonb_array_length(j->'rows') = 2 from letters_due(1) j));
select pg_temp.ok('marks the desk''s own houses only', letters_mailed(array(select id from leads)||'99999999-9999-9999-9999-999999999999'::uuid) = 8);
select pg_temp.ok('a second tap changes nothing', letters_mailed(array(select id from leads)) = 0);
select pg_temp.ok('the deal''s log says so', (select count(*) = 3 from deal_events where body = 'Letter 1 mailed to the owner'));
select pg_temp.ok('nobody is due again right away', (select j->>'owners' = '0' from letters_due(25) j));
update leads set mailed_at = now() - interval '31 days';
select pg_temp.ok('they come back after 30 days', (select j->>'owners' = '2' from letters_due(25) j));
update leads set letters = 3 where parcel_id = 'p3';
select pg_temp.ok('three letters is the end', (select j->>'owners' = '1' from letters_due(25) j));
select pg_temp.ok('a stop covers every house of the owner', stop_letters('1 test st') = 2);
select pg_temp.ok('and they are never due', (select j->>'owners' = '0' from letters_due(25) j));
select pg_temp.ok('nor marked', letters_mailed(array(select id from leads where parcel_id = 'p1')) = 0);
do $$ begin perform refresh_lead_owners('11111111-1111-1111-1111-111111111111', '[]'); raise exception 'FAIL a user can refresh owners'; exception when insufficient_privilege then raise notice 'ok only the server refreshes owners'; end $$;
reset role; set role anon;
do $$ begin perform letters_due(5); raise exception 'FAIL anon reads letters'; exception when insufficient_privilege then raise notice 'ok signed out gets nothing'; end $$;
reset role; set role service_role;
select pg_temp.ok('Scout fills in the ZIP and leaves the rest', refresh_lead_owners(:'me', '[{"parcel_id":"p4","owner":"NOZIP, LEE","owner_mailing":"4 EXAMPLE AVE, TESTVILLE, MI, 48299"},{"parcel_id":"p1","owner":"SAMPLE, PAT","owner_mailing":"9 EXAMPLE AVE, TESTVILLE, MI, 48299"},{"parcel_id":"p5","owner":"X","owner_mailing":null}]') = 1);
select pg_temp.ok('a respelled name is saved', refresh_lead_owners(:'me', '[{"parcel_id":"p1","owner":"SAMPLE, PATRICIA","owner_mailing":"9 EXAMPLE AVE, TESTVILLE, MI, 48299"}]') = 1);
select pg_temp.ok('its stop stays, its letters start over', (select no_mail and letters = 0 and mailed_at is null from leads where user_id = :'me' and parcel_id = 'p1'));
select pg_temp.ok('the other desk is untouched', (select mailed_at is null and not no_mail and owner = 'SAMPLE, PAT' from leads where user_id = :'other'));
