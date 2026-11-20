-- Saved copies of Detroit county answers (public records), shared by every user.
-- The lookup and scout functions read from here first and fall back to the last good copy
-- when the county's server is slow or down, so the app never stalls on it.
create table if not exists public.county_cache (
  key text primary key,
  body jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.county_cache enable row level security;
-- No policies: only the server (service role) reads or writes it.
revoke all on public.county_cache from anon, authenticated;

-- Keep the busiest data warm: every 4 hours, refresh sales for every ZIP a user works in.
create extension if not exists pg_cron;

create or replace function public.warm_county_cache() returns void
language plpgsql security definer set search_path = public as $$
declare
  zips text[];
begin
  select array_agg(distinct z) into zips
  from (select unnest(markets) as z from profiles) m
  where z ~ '^482[0-9]{2}$';
  if zips is null then return; end if;
  for i in 1 .. array_length(zips, 1) by 5 loop
    perform net.http_post(
      url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/lookup',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc'
      ),
      body := jsonb_build_object('warmZips', zips[i:i+4]),
      timeout_milliseconds := 120000
    );
  end loop;
end $$;
revoke all on function public.warm_county_cache() from public, anon, authenticated;

select cron.schedule('warm-county-cache', '7 */4 * * *', $$select public.warm_county_cache()$$);
