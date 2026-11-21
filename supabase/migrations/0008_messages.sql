-- Messages: two-way texting through each user's own Dialpad account, run by the A.R.E.S. agents.
-- Envoy drafts replies and blasts; nothing goes out until the user approves it.
-- Blasts only reach contacts who opted in; STOP replies opt a number out everywhere.

-- One Dialpad connection per user. The API key never leaves the server:
-- no client policies, so only edge functions (service role) can read or write it.
create table if not exists public.dialpad_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  api_key text not null,
  from_number text not null,                 -- E.164, the user's Dialpad number
  webhook_id text,
  subscription_id text,
  webhook_secret text not null,
  connected_at timestamptz not null default now()
);
alter table public.dialpad_accounts enable row level security;
revoke all on public.dialpad_accounts from anon, authenticated;

-- What the app may know about the connection (never the key).
create or replace function public.dialpad_status()
returns table (from_number text, connected_at timestamptz)
language sql stable security definer set search_path = public as $$
  select from_number, connected_at from dialpad_accounts where user_id = auth.uid();
$$;
revoke all on function public.dialpad_status() from public, anon;
grant execute on function public.dialpad_status() to authenticated;

-- A conversation with one phone number.
create table if not exists public.sms_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  phone text not null,                       -- E.164
  name text,
  contact_id uuid references public.buyer_contacts on delete set null,
  deal_id uuid references public.deals on delete set null,
  last_at timestamptz not null default now(),
  last_preview text,
  unread int not null default 0,
  opted_out boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, phone)
);
create index if not exists sms_threads_recent on public.sms_threads (user_id, last_at desc);
alter table public.sms_threads enable row level security;
create policy "own threads" on public.sms_threads for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- A text blast. Drafted (by the user or Envoy), approved by the user, then sent in the background.
create table if not exists public.sms_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  deal_id uuid references public.deals on delete set null,
  name text not null,
  body text not null,
  status text not null default 'draft' check (status in ('draft','sending','done','cancelled')),
  recipients int not null default 0,
  sent int not null default 0,
  failed int not null default 0,
  replies int not null default 0,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.sms_campaigns enable row level security;
create policy "own campaigns" on public.sms_campaigns for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Every text in and out. status: draft (Envoy's suggestion, not sent) -> queued (approved) -> sent/delivered/failed; received for inbound.
create table if not exists public.sms_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  thread_id uuid not null references public.sms_threads on delete cascade,
  campaign_id uuid references public.sms_campaigns on delete set null,
  direction text not null check (direction in ('in','out')),
  body text not null,
  status text not null check (status in ('draft','queued','sent','delivered','failed','received','cancelled')),
  agent text,                                -- 'envoy' when an agent wrote it
  dialpad_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists sms_messages_thread on public.sms_messages (thread_id, created_at);
create index if not exists sms_messages_queued on public.sms_messages (created_at) where status = 'queued';
create unique index if not exists sms_messages_dialpad on public.sms_messages (user_id, dialpad_id) where dialpad_id is not null;
alter table public.sms_messages enable row level security;
-- Users read everything of theirs, and may write drafts or queue an approved message.
-- Moving to sent/delivered/received is done by the server only.
create policy "own messages read" on public.sms_messages for select using (user_id = auth.uid());
create policy "own messages write" on public.sms_messages for insert with check (user_id = auth.uid() and status in ('draft','queued'));
create policy "own messages edit" on public.sms_messages for update using (user_id = auth.uid() and status in ('draft','queued'))
  with check (user_id = auth.uid() and status in ('draft','queued','cancelled'));
create policy "own messages delete" on public.sms_messages for delete using (user_id = auth.uid() and status = 'draft');

-- Never queue a text to a number that said STOP.
create or replace function public.sms_block_opted_out() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'out' and new.status = 'queued' and exists (select 1 from sms_threads t where t.id = new.thread_id and t.opted_out) then
    raise exception 'This number replied STOP and can''t be texted.';
  end if;
  return new;
end $$;
drop trigger if exists sms_block_opted_out on public.sms_messages;
create trigger sms_block_opted_out before insert or update of status on public.sms_messages
  for each row execute function public.sms_block_opted_out();

alter publication supabase_realtime add table public.sms_messages;
alter publication supabase_realtime add table public.sms_threads;

-- The send worker: every minute, push queued texts out through Dialpad.
select cron.schedule('sms-worker', '* * * * *', $$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/messages',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc'),
    body := '{"action":"work"}'::jsonb,
    timeout_milliseconds := 60000
  ) where exists (select 1 from public.sms_messages where status = 'queued')
$$);
