-- Calls through the user's Acq. Desk number (Telnyx Voice API): click-to-call (rings the user's phone, then the
-- other person), inbound calls (ring the user, the assistant answers if they don't), and assistant call-backs to
-- people who agreed to calls. Recorded with a notice, transcribed, summarized into the deal. Additive only; safe to re-run.
-- Rules in packages/engine/src/voice.ts (tested); functions `voice` (the app) and `telnyx-voice` (Telnyx webhooks).

-- 0001_init made a placeholder `calls` table (direction, other_party, recording_url, text transcript) that nothing
-- ever wrote. Replace it only while it still has that old shape and no rows; otherwise leave it alone.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'calls' and column_name = 'other_party')
     and not exists (select 1 from public.calls) then
    drop table public.calls;
  end if;
end $$;

create table if not exists public.calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('bridge', 'inbound', 'ai')),
  purpose text check (purpose in ('intake', 'followup', 'schedule')),
  phone text not null,                          -- E.164, the other person
  name text,
  deal_id uuid references public.deals on delete set null,
  thread_id uuid references public.sms_threads on delete set null,
  from_number text not null,                    -- the user's Acq. Desk number
  user_phone text,                              -- the user's own phone that was rung (bridge / forwarded inbound)
  status text not null default 'ringing_you' check (status in
    ('ringing_you', 'ringing_them', 'in_progress', 'assistant', 'completed', 'no_answer', 'busy', 'voicemail', 'canceled', 'failed')),
  user_leg text,                                -- Telnyx call_control_id of the user's phone leg
  party_leg text,                               -- ... of the other person's leg
  session_id text,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_s integer,
  recording_id text,
  transcript jsonb not null default '[]'::jsonb, -- [{who: you|them|assistant, text}]
  gathered jsonb,                               -- what the assistant collected
  outcome text,
  summary text,
  summarized_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists calls_user_recent on public.calls (user_id, created_at desc);
create index if not exists calls_deal on public.calls (deal_id, created_at desc) where deal_id is not null;
create index if not exists calls_legs on public.calls (party_leg) where party_leg is not null;
alter table public.calls enable row level security;
drop policy if exists "own calls read" on public.calls;
create policy "own calls read" on public.calls for select using (user_id = auth.uid());
-- Users read their own calls (row-level security); only the server writes them. New tables get no default grants here.
revoke all on public.calls from anon;
revoke insert, update, delete on public.calls from authenticated;
grant select on public.calls to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.calls;
exception when duplicate_object then null; end $$;

-- Transcript lines arrive as separate webhooks, often at the same moment: append atomically.
create or replace function public.call_add_line(p_call uuid, p_who text, p_text text)
returns void language sql security definer set search_path = public as $$
  update public.calls
     set transcript = transcript || jsonb_build_array(jsonb_build_object('who', p_who, 'text', left(p_text, 2000)))
   where id = p_call and jsonb_array_length(transcript) < 2000;
$$;
revoke all on function public.call_add_line(uuid, text, text) from public, anon, authenticated;
grant execute on function public.call_add_line(uuid, text, text) to service_role;

-- The user's line does calls too.
alter table public.sms_lines add column if not exists voice_ready boolean not null default false; -- number attached to the voice app
alter table public.sms_lines add column if not exists forward_to text;                             -- the user's own phone (E.164); null = profile phone
alter table public.sms_lines add column if not exists ring_me boolean not null default true;       -- inbound calls ring the user first
alter table public.sms_lines add column if not exists ai_answer boolean not null default true;     -- the assistant answers when they don't

create or replace function public.voice_line_status()
returns table (provider text, from_number text, voice_ready boolean, forward_to text, ring_me boolean, ai_answer boolean)
language sql stable security definer set search_path = public as $$
  select provider, from_number, voice_ready, forward_to, ring_me, ai_answer from public.sms_lines where user_id = auth.uid();
$$;
revoke all on function public.voice_line_status() from public, anon;
grant execute on function public.voice_line_status() to authenticated;

-- Per person: may the assistant call them, and did they ask not to be called.
alter table public.sms_threads add column if not exists call_ok_at timestamptz;    -- agreed to calls from the assistant
alter table public.sms_threads add column if not exists called_in_at timestamptz;  -- last time they called the user's number
alter table public.sms_threads add column if not exists do_not_call_at timestamptz; -- asked not to be called

-- Daily caps for calls (per account): calls the user starts, and assistant calls.
alter table public.usage_daily drop constraint if exists usage_daily_kind_check;
alter table public.usage_daily add constraint usage_daily_kind_check
  check (kind in ('ai_drafts', 'texts_out', 'analyses', 'calls_out', 'ai_calls'));
insert into public.app_config (key, value) values ('daily_calls_out', '300'), ('daily_ai_calls', '40')
on conflict (key) do nothing;
