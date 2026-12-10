-- Buyer Engine: a follow-up scan 10 minutes after buyer-scan. County pages are saved to county_cache as they arrive,
-- so this run reads what the first one fetched, asks the county only for what's missing, and saves even if a ZIP still fails.
select cron.schedule('buyer-scan-final', '51 9 * * *', $cron$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/buyers',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"scan","final":true}'::jsonb,
    timeout_milliseconds := 150000
  );
$cron$);
