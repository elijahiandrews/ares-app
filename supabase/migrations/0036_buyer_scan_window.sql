-- Buyer Engine: the county answers two-year ZIP queries slowly (about one more ZIP finishes per run),
-- so buyer-scan runs every 10 minutes from 09:00 to 10:50 UTC. Pages already fetched come from county_cache,
-- each run gets further, and the first run that has every ZIP saves. buyer-scan-final moves to 10:55 UTC
-- and saves whatever it has if a ZIP still hasn't answered.
select cron.alter_job((select jobid from cron.job where jobname = 'buyer-scan'), schedule := '*/10 9-10 * * *');
select cron.alter_job((select jobid from cron.job where jobname = 'buyer-scan-final'), schedule := '55 10 * * *');
