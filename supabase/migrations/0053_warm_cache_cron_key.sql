-- 0053: the warm-county-cache cron sends the cron key (Build request 20261218-warm-cache-cron-key).
-- Since `lookup` started requiring `fromCron` for {warmZips}, warm_county_cache() (0007) posted with only the anon
-- Bearer and every call answered 403, so county sales stopped being refreshed every 4 hours. Same function, plus the
-- `x-cron-key` header from app_config.cron_token, as bulk-work (0047) and the other cron callers send it.
create or replace function public.warm_county_cache() returns void
language plpgsql security definer set search_path = public as $$
declare
  zips text[];
  key text := (select value from public.app_config where key = 'cron_token');
begin
  select array_agg(distinct z) into zips
  from (select unnest(markets) as z from profiles) m
  where z ~ '^482[0-9]{2}$';
  if zips is null or key is null then return; end if;
  for i in 1 .. array_length(zips, 1) by 5 loop
    perform net.http_post(
      url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/lookup',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc',
        'x-cron-key', key
      ),
      body := jsonb_build_object('warmZips', zips[i:i+4]),
      timeout_milliseconds := 120000
    );
  end loop;
end $$;
revoke all on function public.warm_county_cache() from public, anon, authenticated;
