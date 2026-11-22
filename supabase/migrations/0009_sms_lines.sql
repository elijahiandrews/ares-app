-- Each user's texting line. Default: a Telnyx number AcqDesk gives them (provider 'telnyx').
-- Users who already pay for Dialpad can connect it instead (provider 'dialpad', key in dialpad_accounts).
create table if not exists public.sms_lines (
  user_id uuid primary key references auth.users on delete cascade,
  provider text not null check (provider in ('telnyx','dialpad')),
  from_number text not null unique,          -- E.164; inbound texts are routed by this
  provider_number_id text,
  created_at timestamptz not null default now()
);
alter table public.sms_lines enable row level security;
revoke all on public.sms_lines from anon, authenticated;

insert into public.sms_lines (user_id, provider, from_number)
select user_id, 'dialpad', from_number from public.dialpad_accounts
on conflict do nothing;

create or replace function public.sms_line_status()
returns table (provider text, from_number text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select provider, from_number, created_at from sms_lines where user_id = auth.uid();
$$;
revoke all on function public.sms_line_status() from public, anon;
grant execute on function public.sms_line_status() to authenticated;
