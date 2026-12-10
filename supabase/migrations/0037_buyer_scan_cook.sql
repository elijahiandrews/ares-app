-- Buyer Engine: Cook County buyers. The `buyers` scan with market "cook" profiles the $1M+ Cook deeds the
-- `markets` function loaded into market_deals (no county call), daily after the Detroit window.
select cron.schedule('buyer-scan-cook', '7 11 * * *', $cron$
  select net.http_post(
    url := 'https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/buyers',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select substring(command from 'Bearer ([A-Za-z0-9._-]+)') from cron.job where jobname = 'sms-worker'), 'x-cron-key', (select value from public.app_config where key = 'cron_token')),
    body := '{"action":"scan","market":"cook"}'::jsonb,
    timeout_milliseconds := 150000
  );
$cron$);
