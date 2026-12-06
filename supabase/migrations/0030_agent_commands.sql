-- Talk to your agents (Elijah, Dec 6): orders the user gives by voice (calling their Acq. Desk number from their own
-- phone), by text, or in the command center's Talk panel, with the agents' replies. Additive only.

create table if not exists public.agent_commands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  channel text not null check (channel in ('app', 'voice', 'sms')),
  body text not null,
  reply text,
  -- awaiting_yes: an approval waits for YES (a tap in the app, or YES from the user's own phone) until expires_at
  status text not null default 'answered' check (status in ('answered', 'awaiting_yes', 'done', 'cancelled', 'expired')),
  action jsonb,
  expires_at timestamptz,
  provider_id text,                             -- the Telnyx message id of a texted order (retries are ignored)
  created_at timestamptz not null default now()
);
create index if not exists agent_commands_user_time on public.agent_commands (user_id, created_at desc);
create unique index if not exists agent_commands_provider_id on public.agent_commands (provider_id) where provider_id is not null;

alter table public.agent_commands enable row level security;
drop policy if exists "read own commands" on public.agent_commands;
create policy "read own commands" on public.agent_commands for select to authenticated using (auth.uid() = user_id);
-- only the server writes (the agents, telnyx-voice and telnyx-hook functions, with the service role)
grant select on public.agent_commands to authenticated;
grant all on public.agent_commands to service_role;

-- the user calling their own Acq. Desk number from their own phone talks to their agents
alter table public.calls drop constraint if exists calls_kind_check;
alter table public.calls add constraint calls_kind_check check (kind in ('bridge', 'inbound', 'ai', 'desk'));
