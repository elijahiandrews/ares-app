-- Buyer intros, Phase 2b: send from the user's own Gmail (Buyer Engine Spec §5-6; Acq.Desk Pro; Elijah 2026-12-16).
-- Builds on 0048. Function `gmail` (deployed with JWT verification off: Google's redirect carries no token, so the
-- function checks each app call's token itself with Supabase Auth).
--
-- Connect: the app asks `gmail` {action: connect} for Google's consent link; Google sends the user back to `gmail`
-- with a code; the function swaps it for tokens and stores them AES-GCM encrypted (secret GMAIL_TOKEN_KEY) in
-- gmail_accounts, which only the service role can read. Each person connects their own Gmail (a teammate sends from
-- theirs). Disconnect revokes the token at Google and deletes the row.
--
-- Send: approved intros the user queues (queue_intros_gmail) are sent by cron `gmail-work` (every minute): one send every
-- 10 seconds per mailbox, at most app_config.intros_daily per 24 hours, each through Gmail's API from the user's
-- address with List-Unsubscribe headers. Replies: every 10 minutes the worker opens only the threads of intros it sent
-- (by thread id) and saves the buyer's first reply, sorted like a pasted one (STOP stops every channel).
--
-- Until Google verifies the app (restricted scopes), only Google test users Elijah adds can connect.

create table if not exists public.gmail_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  refresh_token_enc text not null,
  access_token_enc text,
  access_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  last_error text,
  last_sent_at timestamptz
);
alter table public.gmail_accounts enable row level security;
revoke all on public.gmail_accounts from anon, authenticated;

create table if not exists public.gmail_oauth_states (
  state uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.gmail_oauth_states enable row level security;
revoke all on public.gmail_oauth_states from anon, authenticated;

alter table public.buyer_intros drop constraint if exists buyer_intros_status_check;
alter table public.buyer_intros add constraint buyer_intros_status_check check (status in ('approved', 'queued', 'sent', 'replied', 'cancelled', 'failed'));
alter table public.buyer_intros add column if not exists sent_by uuid references auth.users(id) on delete set null;
alter table public.buyer_intros add column if not exists gmail_message_id text;
alter table public.buyer_intros add column if not exists gmail_thread_id text;
alter table public.buyer_intros add column if not exists send_error text;
alter table public.buyer_intros add column if not exists send_tries integer not null default 0;
alter table public.buyer_intros add column if not exists reply_checked_at timestamptz;
create index if not exists buyer_intros_queue on public.buyer_intros (sent_by, approved_at) where status = 'queued';
create index if not exists buyer_intros_gmail_open on public.buyer_intros (reply_checked_at) where via = 'gmail' and status = 'sent';

-- Is the signed-in person's Gmail connected? (Never returns a token.)
create or replace function public.my_gmail()
returns jsonb language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null else
    coalesce((select jsonb_build_object('connected', true, 'email', g.email, 'since', g.connected_at, 'problem', g.last_error)
              from public.gmail_accounts g where g.user_id = auth.uid()),
             jsonb_build_object('connected', false)) end;
$$;
revoke all on function public.my_gmail() from public, anon;
grant execute on function public.my_gmail() to authenticated;

-- Queue approved intros to send from the signed-in person's connected Gmail.
create or replace function public.queue_intros_gmail(p_ids uuid[])
returns integer language plpgsql volatile security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Sign in again.'; end if;
  if not public.desk_can_write() then raise exception 'Viewers can''t send intros.'; end if;
  if not exists (select 1 from public.gmail_accounts where user_id = auth.uid()) then
    raise exception 'Connect your Gmail first (Settings → Gmail for buyer intros).';
  end if;
  update public.buyer_intros i set status = 'queued', via = 'gmail', sent_by = auth.uid(), send_error = null
  where i.id = any(p_ids) and i.user_id = public.my_desk() and i.status in ('approved', 'failed')
    and not exists (select 1 from public.buyer_contacts c where c.id = i.contact_id and c.do_not_contact);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.queue_intros_gmail(uuid[]) from public, anon;
grant execute on function public.queue_intros_gmail(uuid[]) to authenticated;

-- The reply logic, for the worker (service role). record_intro_reply (0048) does the same for a pasted reply.
create or replace function public.apply_intro_reply(p_id uuid, p_text text, p_kind text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare r record;
begin
  if p_kind not in ('stop', 'text_me', 'interested', 'send_me_deals', 'change_buy_box', 'not_interested', 'unclear') then raise exception 'Unknown reply type.'; end if;
  select * into r from public.buyer_intros where id = p_id;
  if r.id is null or r.reply_kind is not null then return; end if;
  update public.buyer_intros set status = 'replied', reply = left(p_text, 4000), reply_kind = p_kind, replied_at = now() where id = p_id;
  if p_kind = 'stop' then
    update public.buyer_contacts set do_not_contact = true where id = r.contact_id;
    update public.buyer_intros set status = 'cancelled' where contact_id = r.contact_id and status in ('approved', 'queued');
  elsif p_kind = 'text_me' then
    update public.buyer_contacts set opted_in = true, opt_in_text_at = now(),
      opt_in_evidence = 'Replied by email on ' || to_char(now(), 'Mon DD, YYYY') || ': ' || left(p_text, 300)
    where id = r.contact_id;
  end if;
  insert into public.deal_events (user_id, deal_id, agent, kind, body)
  values (r.user_id, r.deal_id, 'logger', 'note', r.name || ' replied to the intro by email (' || replace(p_kind, '_', ' ') || ')');
end;
$$;
revoke all on function public.apply_intro_reply(uuid, text, text) from public, anon, authenticated;
grant execute on function public.apply_intro_reply(uuid, text, text) to service_role;

-- A STOP link or reply also cancels intros waiting in the Gmail queue.
create or replace function public.unsubscribe_buyer(p_token uuid)
returns boolean language plpgsql volatile security definer set search_path = public as $$
declare c uuid;
begin
  update public.buyer_contacts set do_not_contact = true where unsub_token = p_token returning id into c;
  if c is null then return false; end if;
  update public.buyer_intros set status = 'cancelled' where contact_id = c and status in ('approved', 'queued');
  return true;
end;
$$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('gmail-work') where exists (select 1 from cron.job where jobname = 'gmail-work');
    perform cron.schedule('gmail-work', '* * * * *', $cron$
      select net.http_post(
        url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/gmail',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
        body := '{"action":"work"}'::jsonb,
        timeout_milliseconds := 90000
      )
      where exists (select 1 from public.buyer_intros where status = 'queued')
         or (extract(minute from now())::int % 10 = 3 and exists (select 1 from public.buyer_intros where via = 'gmail' and status = 'sent'));
    $cron$);
  end if;
end $$;

-- A pasted reply now uses the same logic (and also cancels intros waiting in the Gmail queue on STOP).
create or replace function public.record_intro_reply(p_id uuid, p_text text, p_kind text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare r record;
begin
  if not public.desk_can_write() then raise exception 'Viewers can''t change the desk.'; end if;
  if p_kind not in ('stop', 'text_me', 'interested', 'send_me_deals', 'change_buy_box', 'not_interested', 'unclear') then raise exception 'Unknown reply type.'; end if;
  select * into r from public.buyer_intros where id = p_id and user_id = public.my_desk();
  if r.id is null then raise exception 'not your intro' using errcode = '42501'; end if;
  update public.buyer_intros set sent_at = coalesce(sent_at, now()) where id = p_id;
  perform public.apply_intro_reply(p_id, p_text, p_kind);
end;
$$;

-- Sent from the mail app: also for an intro Gmail couldn't send (failed), so the user can send it by hand.
create or replace function public.mark_intro_sent(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public as $$
declare r record;
begin
  if not public.desk_can_write() then raise exception 'Viewers can''t send intros.'; end if;
  select * into r from public.buyer_intros where id = p_id and user_id = public.my_desk();
  if r.id is null then raise exception 'not your intro' using errcode = '42501'; end if;
  if r.status not in ('approved', 'failed') then return; end if;
  if r.contact_id is not null and exists (select 1 from public.buyer_contacts where id = r.contact_id and do_not_contact) then
    update public.buyer_intros set status = 'cancelled' where id = p_id;
    raise exception 'That buyer asked not to be contacted, so this intro was cancelled.';
  end if;
  update public.buyer_intros set status = 'sent', via = 'mail_app', sent_at = now(), send_error = null where id = p_id;
  update public.buyer_contacts set last_contacted_at = now() where id = r.contact_id;
end;
$$;
