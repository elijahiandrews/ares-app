-- 0055: give back a lapsed account's Telnyx number 30 days after its subscription ends (Build request
-- 20261129-release-telnyx-number). Numbers cost Acq.Desk money every month; a returning user just taps Get my number.
-- Releasing a number can't be undone, so the daily job does nothing until app_config.release_lapsed_numbers = 'true'.
-- Who qualifies: a Telnyx line (never a connected Dialpad), not comped, no live or paused subscription, and either
-- the latest subscription ended (canceled / unpaid / incomplete_expired) 30+ days ago, or the account never
-- subscribed and billing has been enforced for 30+ days.
create or replace function public.numbers_to_release(p_limit integer default 50)
returns table (user_id uuid, from_number text, provider_number_id text, ended_at timestamptz)
language sql stable security definer set search_path = public as $$
  with last_sub as (
    select distinct on (s.user_id) s.user_id, s.status, s.updated_at
    from subscriptions s order by s.user_id, s.updated_at desc
  ), enforce as (
    select coalesce((select value::timestamptz from app_config where key = 'billing_enforce_at'), 'infinity'::timestamptz) as at
  )
  select l.user_id, l.from_number, l.provider_number_id,
         coalesce(ls.updated_at, (select at from enforce)) as ended_at
  from sms_lines l
  left join last_sub ls on ls.user_id = l.user_id
  where l.provider = 'telnyx'
    and not coalesce((select comped from profiles p where p.id = l.user_id), false)
    and not exists (select 1 from subscriptions s where s.user_id = l.user_id and s.status in ('active', 'trialing', 'past_due'))
    and (
      (ls.status in ('canceled', 'unpaid', 'incomplete_expired') and ls.updated_at < now() - interval '30 days')
      or (ls.user_id is null and (select at from enforce) < now() - interval '30 days')
    )
  order by 4
  limit greatest(1, least(p_limit, 200));
$$;
revoke all on function public.numbers_to_release(integer) from public, anon, authenticated;
grant execute on function public.numbers_to_release(integer) to service_role;

insert into public.app_config (key, value) values ('release_lapsed_numbers', 'false') on conflict (key) do nothing;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'release-lapsed-numbers') then
    perform cron.unschedule('release-lapsed-numbers');
  end if;
  perform cron.schedule('release-lapsed-numbers', '41 14 * * *', $cron$
    select net.http_post(
      url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/messages',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
      body := '{"action":"release_numbers"}'::jsonb,
      timeout_milliseconds := 120000
    )
    where (select value from public.app_config where key = 'release_lapsed_numbers') = 'true'
  $cron$);
end $$;
