-- Texting reliability (2026-11-28).
-- 1. A 'sending' state: the worker claims a text before handing it to the carrier, so a crash mid-send
--    shows "didn't confirm" instead of a false "Sent".
-- 2. One atomic inbound step (sms_record_inbound): thread, message, unread count, STOP/START and blast
--    replies in a single transaction, safe when the carrier retries or sends two texts at once.
-- 3. A per-conversation "Text OK" mark: the user confirms the person agreed to get texts from them
--    (they gave their number on a form, asked to be texted...). Cold texts need it or an opted-in buyer.
-- 4. Photos (MMS) and retry bookkeeping on messages.

alter table public.sms_messages drop constraint if exists sms_messages_status_check;
alter table public.sms_messages add constraint sms_messages_status_check
  check (status in ('draft','queued','sending','sent','delivered','failed','received','cancelled'));
alter table public.sms_messages add column if not exists media jsonb;
alter table public.sms_messages add column if not exists attempts int not null default 0;
alter table public.sms_messages add column if not exists error_code text;
create index if not exists sms_messages_sending on public.sms_messages (sent_at) where status = 'sending';
create index if not exists sms_messages_provider on public.sms_messages (dialpad_id) where dialpad_id is not null;

alter table public.sms_threads add column if not exists text_ok_at timestamptz;

-- The worker should also wake up to clean up texts stuck in 'sending'.
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'sms-worker'),
  command := replace((select command from cron.job where jobname = 'sms-worker'), $q$where status = 'queued'$q$, $q$where status in ('queued','sending')$q$)
) where exists (select 1 from cron.job where jobname = 'sms-worker');

-- Inbound text, for any provider. Called by telnyx-hook / dialpad-hook (service role only).
-- p_keyword is decided in code (packages/engine/src/sms.ts): 'stop' | 'start' | 'help' | null.
create or replace function public.sms_record_inbound(p_user uuid, p_from text, p_body text, p_provider_id text, p_media jsonb, p_keyword text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t sms_threads%rowtype;
  c_id uuid;
  c_name text;
  digits text := right(regexp_replace(p_from, '\D', '', 'g'), 10);
  camp uuid;
  first_reply boolean;
begin
  if p_provider_id is not null and exists (select 1 from sms_messages where user_id = p_user and dialpad_id = p_provider_id) then
    return jsonb_build_object('status', 'duplicate');
  end if;

  select * into t from sms_threads where user_id = p_user and phone = p_from for update;
  if not found then
    select id, name into c_id, c_name from buyer_contacts
      where user_id = p_user and phone is not null and right(regexp_replace(phone, '\D', '', 'g'), 10) = digits
      order by opted_in desc, created_at limit 1;
    insert into sms_threads (user_id, phone, name, contact_id, last_at)
      values (p_user, p_from, c_name, c_id, now())
      on conflict (user_id, phone) do update set last_at = excluded.last_at
      returning * into t;
  end if;

  -- the blast this is a reply to (the latest blast text in this thread), and whether it's the first reply to it
  select m.campaign_id into camp from sms_messages m
    where m.thread_id = t.id and m.direction = 'out' and m.campaign_id is not null order by m.created_at desc limit 1;
  if camp is not null then
    select not exists (
      select 1 from sms_messages i where i.thread_id = t.id and i.direction = 'in'
        and i.created_at > (select min(o.created_at) from sms_messages o where o.thread_id = t.id and o.campaign_id = camp)
    ) into first_reply;
  end if;

  begin
    insert into sms_messages (user_id, thread_id, direction, body, status, dialpad_id, media)
      values (p_user, t.id, 'in', coalesce(nullif(p_body, ''), case when p_media is not null then '' else '(empty message)' end), 'received', p_provider_id, p_media);
  exception when unique_violation then
    return jsonb_build_object('status', 'duplicate');
  end;

  update sms_threads set
    last_at = now(),
    last_preview = left(coalesce(nullif(p_body, ''), case when p_media is not null then 'Photo' else '' end), 140),
    unread = unread + 1,
    opted_out = case when p_keyword = 'stop' then true when p_keyword = 'start' then false else opted_out end
  where id = t.id
  returning * into t;

  if p_keyword = 'stop' then
    update sms_messages set status = 'cancelled' where thread_id = t.id and status in ('queued', 'draft');
    if t.contact_id is not null then update buyer_contacts set opted_in = false, do_not_contact = true where id = t.contact_id; end if;
  elsif p_keyword = 'start' and t.contact_id is not null then
    update buyer_contacts set opted_in = true, do_not_contact = false where id = t.contact_id;
  end if;

  if camp is not null and first_reply then
    update sms_campaigns set replies = replies + 1 where id = camp;
  end if;

  return jsonb_build_object('status', 'new', 'thread_id', t.id, 'opted_out', t.opted_out, 'name', t.name, 'deal_id', t.deal_id, 'contact_id', t.contact_id);
end $$;
revoke all on function public.sms_record_inbound(uuid, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.sms_record_inbound(uuid, text, text, text, jsonb, text) to service_role;
