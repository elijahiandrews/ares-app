-- Server-only settings. Holds the secret token in the Telnyx webhook URL (used when no Telnyx public key is set).
create table if not exists public.app_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;
insert into public.app_config (key, value)
values ('telnyx_webhook_token', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;
