-- SUPERSEDED: never applied. The live database got its daily cleanup from 0015_scale_guards (applied 2026-11-29). Kept for history only; do not apply.
-- Scale Plan fix B (2026-11-28): trim logs every day so the database doesn't bloat.
-- Also: the scheduled jobs now send a private token (app_config key 'cron_token', created with
-- gen_random_bytes; app_config is readable only by the service role) in an `x-cron-key` header,
-- and the `agents` tick and the `messages` send worker refuse requests without it.
create or replace function public.purge_old_rows()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare jobs integer; http integer; events integer;
begin
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  get diagnostics jobs = row_count;
  delete from net._http_response where created < now() - interval '3 days';
  get diagnostics http = row_count;
  -- agent activity older than 90 days, except stage changes and open tasks
  delete from public.deal_events
   where created_at < now() - interval '90 days'
     and kind <> 'stage'
     and not (kind = 'followup' and done_at is null);
  get diagnostics events = row_count;
  return jsonb_build_object('job_runs', jobs, 'http_responses', http, 'events', events);
end;
$$;
revoke all on function public.purge_old_rows() from public, anon, authenticated;

select cron.schedule('purge-old-rows', '23 9 * * *', 'select public.purge_old_rows()');
