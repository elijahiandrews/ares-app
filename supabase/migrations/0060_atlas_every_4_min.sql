-- The county loader (markets-atlas, 0057) ran once an hour: about 65,000 source rows a run. The statewide layers added
-- Dec 21, 2026 hold millions of rows, so it now runs every 4 minutes. A run stops itself inside 2 minutes and saves its
-- place after every page, and a source that is up to date rests 30 days, so the extra runs return at once.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(job_id := jobid, schedule := '2-59/4 * * * *') from cron.job where jobname = 'markets-atlas';
  end if;
end $$;
