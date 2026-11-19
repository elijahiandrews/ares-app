-- Phone link: messages composed anywhere (e.g. the web dashboard) are handed to the user's phone,
-- which opens them in its own Messages/Mail so they go out from the user's own number and email.
create table if not exists public.outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  deal_id uuid references public.deals on delete set null,
  channel text not null check (channel in ('text','email','call')),
  to_name text,
  to_address text not null,
  subject text,
  body text not null default '',
  agent text,
  status text not null default 'queued' check (status in ('queued','opened','sent','cancelled','failed')),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists outbox_queued on public.outbox (user_id, created_at) where status = 'queued';
alter table public.outbox enable row level security;
create policy "own outbox" on public.outbox for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Which devices a user has A.R.E.S. open on, so the dashboard can show "phone connected".
create table if not exists public.devices (
  id text not null,                          -- stable id per install
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  platform text not null,                    -- ios | android | web
  label text,
  can_text boolean not null default false,
  last_seen timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.devices enable row level security;
create policy "own devices" on public.devices for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- live updates to the phone
alter publication supabase_realtime add table public.outbox;
