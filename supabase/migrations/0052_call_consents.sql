-- 0052: consent records for assistant calls (Command request 20261207-opt-out-words, part 2; Strategy Part 1 §4).
-- An AI voice counts as an artificial voice, so the assistant calls only a number with a consent record that says
-- when and how the person agreed, their exact words and the business they agreed to hear from, plus the recording
-- for a consent given on a call. Records are evidence: only the server writes them (the `voice` function), users
-- read their own desk's, and a revoked record stays with its revoked_at.
create table if not exists public.call_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid not null references public.sms_threads(id) on delete cascade,
  phone text not null,
  how text not null check (how in ('written', 'text', 'web_form', 'recorded_call')),
  words text not null check (char_length(btrim(words)) >= 12 and char_length(words) <= 1000),
  business text not null check (char_length(btrim(business)) >= 2 and char_length(business) <= 120),
  recording_url text check (recording_url is null or recording_url ~ '^https://'),
  call_id uuid references public.calls(id) on delete set null,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (how <> 'recorded_call' or recording_url is not null or call_id is not null)
);
create index if not exists call_consents_thread on public.call_consents (thread_id) where revoked_at is null;

alter table public.call_consents enable row level security;
drop policy if exists "read own call consents" on public.call_consents;
create policy "read own call consents" on public.call_consents for select to authenticated using (user_id = public.my_desk());
revoke insert, update, delete on public.call_consents from anon, authenticated;
